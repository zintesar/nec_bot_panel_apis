import { Injectable } from '@nestjs/common';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';

export interface R2ObjectResult {
  stream: Readable;
  contentType?: string;
  contentLength?: number;
}

@Injectable()
export class R2StorageService {
  private cachedClient: S3Client | null = null;
  private cachedConfigKey = '';

  private resolveConfig() {
    const enabled = (process.env.R2_ENABLED || '').trim().toLowerCase() === 'true';
    const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
    const bucket = (process.env.R2_BUCKET_NAME || '').trim();
    return { enabled, accountId, accessKeyId, secretAccessKey, bucket };
  }

  isEnabled(): boolean {
    const { enabled, accountId, accessKeyId, secretAccessKey, bucket } =
      this.resolveConfig();
    return Boolean(enabled && accountId && accessKeyId && secretAccessKey && bucket);
  }

  shouldUploadMimeType(mimeType?: string): boolean {
    const mode = (process.env.R2_UPLOAD_TYPES || 'all').trim().toLowerCase();
    if (mode === 'image') {
      return String(mimeType || '').toLowerCase().startsWith('image/');
    }
    return true;
  }

  private getClient(): { client: S3Client; bucket: string } {
    const { accountId, accessKeyId, secretAccessKey, bucket } = this.resolveConfig();
    if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
      throw new Error('Cloudflare R2 credentials or bucket name are not configured');
    }

    const configKey = `${accountId}:${accessKeyId}:${secretAccessKey}`;
    if (!this.cachedClient || this.cachedConfigKey !== configKey) {
      this.cachedClient = new S3Client({
        region: 'auto',
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
      });
      this.cachedConfigKey = configKey;
    }

    return { client: this.cachedClient, bucket };
  }

  async uploadBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    const { client, bucket } = this.getClient();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType || 'application/octet-stream',
      }),
    );
  }

  async objectExists(key: string): Promise<boolean> {
    const { client, bucket } = this.getClient();
    try {
      await client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
        }),
      );
      return true;
    } catch (err: any) {
      const status = err?.$metadata?.httpStatusCode;
      if (status === 404 || err?.name === 'NotFound') {
        return false;
      }
      throw err;
    }
  }

  async getObject(key: string): Promise<R2ObjectResult> {
    const { client, bucket } = this.getClient();
    const res = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    if (!res.Body) {
      throw new Error(`Empty R2 response body for key ${key}`);
    }

    return {
      stream: res.Body as Readable,
      contentType: res.ContentType,
      contentLength: res.ContentLength,
    };
  }
}
