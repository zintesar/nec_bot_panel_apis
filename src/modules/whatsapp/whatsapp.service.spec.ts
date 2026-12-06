import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import axios from 'axios';
import { WhatsAppService } from './whatsapp.service';
import {
  CHAT_ACTIVITY_REPOSITORY,
  CHAT_REPOSITORY,
  CUSTOMER_REPOSITORY,
  USER_REPOSITORY,
} from '@config/constants';
import { EmailSendService } from '../email-send/email-send.service';
import { WebPushService } from '../web-push/web-push.service';
import { ChatStreamService } from '../chat-stream/chat-stream.service';
import { ChatSessionService } from '../chat-session/chat-session.service';

jest.mock('axios');
jest.mock('@config/winstonLog', () => ({
  winstonLog: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('WhatsAppService - downloadMedia', () => {
  let service: WhatsAppService;
  let tempDir: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nec-wa-media-'));
    process.env.WHATSAPP_ACCESS_TOKEN = 'test_wa_token';
    process.env.WHATSAPP_MEDIA_DIR = tempDir;
    process.env.MINIO_MEDIA_BASE_URL = 'https://minio.example.com/nec-bot/';
    process.env.WHATSAPP_MEDIA_MAX_BYTES = '1048576';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WhatsAppService,
        { provide: CHAT_ACTIVITY_REPOSITORY, useValue: {} },
        { provide: CHAT_REPOSITORY, useValue: {} },
        { provide: USER_REPOSITORY, useValue: {} },
        { provide: CUSTOMER_REPOSITORY, useValue: {} },
        { provide: EmailSendService, useValue: {} },
        { provide: WebPushService, useValue: {} },
        { provide: ChatStreamService, useValue: {} },
        { provide: ChatSessionService, useValue: {} },
      ],
    }).compile();

    service = module.get<WhatsAppService>(WhatsAppService);
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  });

  it('should download media, verify SHA-256, write to mounted storage, and return MinIO URL', async () => {
    const payloadBuffer = Buffer.from('fake-jpeg-bytes');
    const expectedSha = createHash('sha256').update(payloadBuffer).digest('hex');

    mockedAxios.get
      .mockResolvedValueOnce({
        data: {
          url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=123',
          mime_type: 'image/jpeg',
          sha256: expectedSha,
          file_size: payloadBuffer.length,
        },
      })
      .mockResolvedValueOnce({
        data: payloadBuffer,
      });

    const result = await service.downloadMedia('media-123', 'act-uuid-1', 'wamid.1');

    expect(result.fileSlug).toBe('act-uuid-1/wamid.1.jpg');
    expect(result.relativeKey).toBe('act-uuid-1/wamid.1.jpg');
    expect(result.mediaBaseUrl).toBe('https://minio.example.com/nec-bot');
    expect(result.mediaUrl).toBe('https://minio.example.com/nec-bot/act-uuid-1/wamid.1.jpg');
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.size).toBe(payloadBuffer.length);
    expect(fs.existsSync(result.filePath)).toBe(true);
  });

  it('should reject media exceeding WHATSAPP_MEDIA_MAX_BYTES', async () => {
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=999',
        mime_type: 'audio/ogg; codecs=opus',
        file_size: 20 * 1024 * 1024,
      },
    });

    await expect(
      service.downloadMedia('media-999', 'act-uuid-1', 'wamid.2'),
    ).rejects.toThrow(BadRequestException);
  });
});
