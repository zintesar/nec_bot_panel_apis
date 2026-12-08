import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { winstonLog } from '@config/winstonLog';
import { R2StorageService } from './r2-storage.service';

export interface MediaSyncSummary {
  uploaded: number;
  deleted: number;
  skipped: number;
  errors: number;
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.amr': 'audio/amr',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
};

@Injectable()
export class MediaR2SyncService implements OnModuleInit, OnModuleDestroy {
  private intervalHandle: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(private readonly r2StorageService: R2StorageService) {}

  onModuleInit(): void {
    if (!this.r2StorageService.isEnabled()) {
      winstonLog.info(
        'Cloudflare R2 sync and local TTL cleanup are disabled (R2_ENABLED != true)',
      );
      return;
    }

    if (process.env.R2_BACKFILL_ON_STARTUP !== 'false') {
      this.syncAndCleanupLocalMedia().catch((err: any) => {
        winstonLog.error(
          `Startup R2 media sync failed: ${err?.message || err}`,
        );
      });
    }

    const intervalMinutes = Math.max(
      1,
      Number(process.env.WHATSAPP_MEDIA_CLEANUP_INTERVAL_MINUTES) || 60,
    );
    this.intervalHandle = setInterval(() => {
      this.syncAndCleanupLocalMedia().catch((err: any) => {
        winstonLog.error(
          `Scheduled R2 media sync failed: ${err?.message || err}`,
        );
      });
    }, intervalMinutes * 60 * 1000);
    this.intervalHandle.unref();
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  inferMimeTypeFromPath(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return EXTENSION_MIME_MAP[ext] || 'application/octet-stream';
  }

  private async collectFiles(dir: string): Promise<string[]> {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await this.collectFiles(fullPath)));
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
    return files;
  }

  private async pruneEmptyParentDir(filePath: string, rootDir: string): Promise<void> {
    let current = path.dirname(filePath);
    while (current !== rootDir && current.startsWith(rootDir + path.sep)) {
      try {
        const remaining = await fs.promises.readdir(current);
        if (remaining.length > 0) {
          break;
        }
        await fs.promises.rmdir(current);
        current = path.dirname(current);
      } catch {
        break;
      }
    }
  }

  /**
   * 1. Uploads any local files missing in R2 (catch-up for files received while R2_ENABLED=false
   *    or missed during an earlier R2 outage).
   * 2. Deletes local files older than WHATSAPP_MEDIA_LOCAL_TTL_HOURS after confirming
   *    they exist in R2.
   */
  async syncAndCleanupLocalMedia(): Promise<MediaSyncSummary> {
    const summary: MediaSyncSummary = {
      uploaded: 0,
      deleted: 0,
      skipped: 0,
      errors: 0,
    };

    if (this.isRunning || !this.r2StorageService.isEnabled()) {
      return summary;
    }

    this.isRunning = true;
    try {
      const mediaDir = path.resolve(
        (process.env.WHATSAPP_MEDIA_DIR || './uploads/whatsapp-media').trim(),
      );
      const ttlHours = Number(process.env.WHATSAPP_MEDIA_LOCAL_TTL_HOURS || 0);
      const cutoffMs = ttlHours > 0 ? Date.now() - ttlHours * 3600 * 1000 : null;

      const files = await this.collectFiles(mediaDir);
      for (const filePath of files) {
        const relativeKey = path.relative(mediaDir, filePath).replace(/\\/g, '/');
        const mimeType = this.inferMimeTypeFromPath(filePath);

        try {
          let existsInR2 = await this.r2StorageService.objectExists(relativeKey);

          // Step A: Catch-up upload for files missed while R2 was disabled or unreachable
          if (!existsInR2 && this.r2StorageService.shouldUploadMimeType(mimeType)) {
            const buffer = await fs.promises.readFile(filePath);
            await this.r2StorageService.uploadBuffer(relativeKey, buffer, mimeType);
            existsInR2 = true;
            summary.uploaded += 1;
            winstonLog.info(`Backfilled local media [${relativeKey}] to Cloudflare R2`);
          }

          // Step B: Delete expired local file only after confirming R2 backup exists
          if (cutoffMs !== null) {
            const stat = await fs.promises.stat(filePath);
            if (stat.mtimeMs < cutoffMs) {
              if (!existsInR2) {
                summary.skipped += 1;
                winstonLog.warn(
                  `Skipping local TTL deletion for [${relativeKey}] because it is not in R2`,
                );
                continue;
              }
              await fs.promises.unlink(filePath);
              await this.pruneEmptyParentDir(filePath, mediaDir);
              summary.deleted += 1;
              winstonLog.info(`Deleted expired local media [${relativeKey}] after R2 sync`);
            }
          }
        } catch (fileErr: any) {
          summary.errors += 1;
          winstonLog.error(
            `Error syncing/cleaning local media [${relativeKey}]: ${fileErr?.message || fileErr}`,
          );
        }
      }

      return summary;
    } finally {
      this.isRunning = false;
    }
  }
}
