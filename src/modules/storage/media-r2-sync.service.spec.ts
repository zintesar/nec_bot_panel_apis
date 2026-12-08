import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MediaR2SyncService } from './media-r2-sync.service';
import { R2StorageService } from './r2-storage.service';

jest.mock('@config/winstonLog', () => ({
  winstonLog: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

describe('MediaR2SyncService', () => {
  const originalEnv = process.env;
  let tempRoot: string;

  const mockR2Storage = {
    isEnabled: jest.fn(),
    shouldUploadMimeType: jest.fn(),
    objectExists: jest.fn(),
    uploadBuffer: jest.fn(),
  } as unknown as jest.Mocked<R2StorageService>;

  beforeEach(() => {
    jest.clearAllMocks();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-sync-test-'));
    process.env = {
      ...originalEnv,
      WHATSAPP_MEDIA_DIR: tempRoot,
      WHATSAPP_MEDIA_LOCAL_TTL_HOURS: '24',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('should skip all uploads and deletions when R2 is disabled', async () => {
    (mockR2Storage.isEnabled as jest.Mock).mockReturnValue(false);

    const fileDir = path.join(tempRoot, 'act-1');
    fs.mkdirSync(fileDir, { recursive: true });
    const filePath = path.join(fileDir, 'photo.jpg');
    fs.writeFileSync(filePath, 'image-bytes');

    const syncService = new MediaR2SyncService(mockR2Storage);
    const summary = await syncService.syncAndCleanupLocalMedia();

    expect(summary).toEqual({ uploaded: 0, deleted: 0, skipped: 0, errors: 0 });
    expect(fs.existsSync(filePath)).toBe(true);
    expect(mockR2Storage.uploadBuffer).not.toHaveBeenCalled();
  });

  it('should backfill files intercepted while disabled and delete expired files confirmed in R2', async () => {
    (mockR2Storage.isEnabled as jest.Mock).mockReturnValue(true);
    (mockR2Storage.shouldUploadMimeType as jest.Mock).mockReturnValue(true);
    (mockR2Storage.objectExists as jest.Mock).mockResolvedValue(false);
    (mockR2Storage.uploadBuffer as jest.Mock).mockResolvedValue(undefined);

    const oldDir = path.join(tempRoot, 'act-old');
    const newDir = path.join(tempRoot, 'act-new');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(newDir, { recursive: true });

    const oldFile = path.join(oldDir, 'old.jpg');
    const newFile = path.join(newDir, 'new.png');
    fs.writeFileSync(oldFile, 'old-image');
    fs.writeFileSync(newFile, 'new-image');

    // Backdate oldFile by 48 hours (> 24h TTL)
    const oldTime = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(oldFile, oldTime, oldTime);

    const syncService = new MediaR2SyncService(mockR2Storage);
    const summary = await syncService.syncAndCleanupLocalMedia();

    expect(summary).toEqual({ uploaded: 2, deleted: 1, skipped: 0, errors: 0 });
    expect(mockR2Storage.uploadBuffer).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(oldDir)).toBe(false); // empty parent dir pruned
    expect(fs.existsSync(newFile)).toBe(true); // within TTL, kept locally
  });

  it('should NOT delete expired local file if it is not confirmed in R2', async () => {
    (mockR2Storage.isEnabled as jest.Mock).mockReturnValue(true);
    (mockR2Storage.shouldUploadMimeType as jest.Mock).mockReturnValue(false); // e.g., R2_UPLOAD_TYPES=image on .ogg
    (mockR2Storage.objectExists as jest.Mock).mockResolvedValue(false);

    const dir = path.join(tempRoot, 'act-audio');
    fs.mkdirSync(dir, { recursive: true });
    const audioFile = path.join(dir, 'voice.ogg');
    fs.writeFileSync(audioFile, 'audio-bytes');

    const oldTime = new Date(Date.now() - 48 * 3600 * 1000);
    fs.utimesSync(audioFile, oldTime, oldTime);

    const syncService = new MediaR2SyncService(mockR2Storage);
    const summary = await syncService.syncAndCleanupLocalMedia();

    expect(summary).toEqual({ uploaded: 0, deleted: 0, skipped: 1, errors: 0 });
    expect(fs.existsSync(audioFile)).toBe(true);
  });
});
