import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { R2StorageService } from './r2-storage.service';

describe('R2StorageService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      R2_ENABLED: 'true',
      R2_ACCOUNT_ID: 'acc-123',
      R2_ACCESS_KEY_ID: 'key-123',
      R2_SECRET_ACCESS_KEY: 'secret-123',
      R2_BUCKET_NAME: 'nec-bot-media',
      R2_UPLOAD_TYPES: 'all',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('should respect R2_ENABLED and required credentials in isEnabled()', () => {
    const service = new R2StorageService();
    expect(service.isEnabled()).toBe(true);

    process.env.R2_ENABLED = 'false';
    expect(service.isEnabled()).toBe(false);

    process.env.R2_ENABLED = 'true';
    delete process.env.R2_BUCKET_NAME;
    expect(service.isEnabled()).toBe(false);
  });

  it('should filter MIME types when R2_UPLOAD_TYPES=image', () => {
    const service = new R2StorageService();
    process.env.R2_UPLOAD_TYPES = 'image';

    expect(service.shouldUploadMimeType('image/jpeg')).toBe(true);
    expect(service.shouldUploadMimeType('audio/ogg')).toBe(false);

    process.env.R2_UPLOAD_TYPES = 'all';
    expect(service.shouldUploadMimeType('audio/ogg')).toBe(true);
  });

  it('should upload buffer, check existence (true/404), and get object stream', async () => {
    const sendSpy = jest
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValueOnce({} as any) // PutObjectCommand
      .mockResolvedValueOnce({} as any) // HeadObjectCommand (exists)
      .mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 }, name: 'NotFound' }) // HeadObjectCommand (404)
      .mockResolvedValueOnce({
        Body: Readable.from(['hello-r2']),
        ContentType: 'image/png',
        ContentLength: 8,
      } as any); // GetObjectCommand

    const service = new R2StorageService();

    await service.uploadBuffer('act-1/img.png', Buffer.from('img'), 'image/png');
    expect(sendSpy.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);

    expect(await service.objectExists('act-1/img.png')).toBe(true);
    expect(sendSpy.mock.calls[1][0]).toBeInstanceOf(HeadObjectCommand);

    expect(await service.objectExists('act-1/missing.png')).toBe(false);

    const obj = await service.getObject('act-1/img.png');
    expect(sendSpy.mock.calls[3][0]).toBeInstanceOf(GetObjectCommand);
    expect(obj.contentType).toBe('image/png');
    expect(obj.contentLength).toBe(8);
  });
});
