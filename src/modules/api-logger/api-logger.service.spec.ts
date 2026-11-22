import { Test, TestingModule } from '@nestjs/testing';
import { ApiLoggerService } from './api-logger.service';
import { LOG_REPOSITORY } from '@config/constants';

describe('ApiLoggerService', () => {
  let service: ApiLoggerService;
  let mockLogModel: { create: jest.Mock };

  beforeEach(async () => {
    mockLogModel = {
      create: jest.fn().mockResolvedValue({ id: 1 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiLoggerService,
        {
          provide: LOG_REPOSITORY,
          useValue: mockLogModel,
        },
      ],
    }).compile();

    service = module.get<ApiLoggerService>(ApiLoggerService);
  });

  describe('maskData', () => {
    it('should mask sensitive keys in an object', () => {
      const input = {
        username: 'alice',
        password: 'superSecretPassword',
        token: 'eyJhbGciOi...',
        access_token: 'xyz123',
        nested: {
          secret: 'shhh',
          regular: 'hello',
        },
      };

      const masked = service.maskData(input);
      expect(masked.username).toBe('alice');
      expect(masked.password).toBe('[FILTERED]');
      expect(masked.token).toBe('[FILTERED]');
      expect(masked.access_token).toBe('[FILTERED]');
      expect(masked.nested.secret).toBe('[FILTERED]');
      expect(masked.nested.regular).toBe('hello');
    });

    it('should mask sensitive keys in an array of objects', () => {
      const input = [
        { password: '123', name: 'user1' },
        { apiKey: 'secret-key', name: 'user2' },
      ];

      const masked = service.maskData(input);
      expect(masked[0].password).toBe('[FILTERED]');
      expect(masked[0].name).toBe('user1');
      expect(masked[1].apiKey).toBe('[FILTERED]');
      expect(masked[1].name).toBe('user2');
    });

    it('should mask inside JSON strings', () => {
      const jsonStr = JSON.stringify({ password: 'secret', note: 'test' });
      const masked = service.maskData(jsonStr);
      const parsed = JSON.parse(masked);
      expect(parsed.password).toBe('[FILTERED]');
      expect(parsed.note).toBe('test');
    });

    it('should handle circular references gracefully', () => {
      const obj: any = { name: 'circular' };
      obj.self = obj;

      const masked = service.maskData(obj);
      expect(masked.name).toBe('circular');
      expect(masked.self).toBe('[Circular]');
    });

    it('should handle primitives and null/undefined safely', () => {
      expect(service.maskData(null)).toBeNull();
      expect(service.maskData(undefined)).toBeUndefined();
      expect(service.maskData('simple text')).toBe('simple text');
      expect(service.maskData(12345)).toBe(12345);
    });
  });

  describe('maskHeaders', () => {
    it('should mask authorization, cookie, set-cookie, and x-api-key', () => {
      const headers = {
        authorization: 'Bearer secret-token',
        cookie: 'session_id=abc123xyz',
        'set-cookie': ['token=123'],
        'x-api-key': 'my-api-key',
        'content-type': 'application/json',
        accept: '*/*',
      };

      const masked = service.maskHeaders(headers);
      expect(masked.authorization).toBe('[FILTERED]');
      expect(masked.cookie).toBe('[FILTERED]');
      expect(masked['set-cookie']).toBe('[FILTERED]');
      expect(masked['x-api-key']).toBe('[FILTERED]');
      expect(masked['content-type']).toBe('application/json');
      expect(masked.accept).toBe('*/*');
    });
  });

  describe('logInbound', () => {
    it('should save inbound call to logRepository with all 5 required fields', async () => {
      await service.logInbound({
        timestamp: '2026-11-19T10:00:00.000Z',
        reqBody: { username: 'testuser', password: 'plainPassword' },
        response: { status: 'success', userId: 'u-123' },
        headers: { authorization: 'Bearer 123', 'content-type': 'application/json' },
        functionName: 'AuthController.login',
        method: 'POST',
        url: '/auth/login',
        statusCode: 200,
        durationMs: 45,
        transactionId: 'tx-101',
      });

      expect(mockLogModel.create).toHaveBeenCalledTimes(1);
      const createArg = mockLogModel.create.mock.calls[0][0];

      expect(createArg.level).toBe('INBOUND_API');
      expect(createArg.createdAt).toBe('2026-11-19T10:00:00.000Z');
      expect(createArg.transactionid).toBe('tx-101');

      const parsedMessage = JSON.parse(createArg.message);
      expect(parsedMessage.timestamp).toBe('2026-11-19T10:00:00.000Z');
      expect(parsedMessage.direction).toBe('INBOUND');
      expect(parsedMessage.for_which_function).toBe('AuthController.login');
      expect(parsedMessage.function).toBe('AuthController.login');
      expect(parsedMessage.method).toBe('POST');
      expect(parsedMessage.url).toBe('/auth/login');
      expect(parsedMessage.headers.authorization).toBe('[FILTERED]');
      expect(parsedMessage.req_body.password).toBe('[FILTERED]');
      expect(parsedMessage.req_body.username).toBe('testuser');
      expect(parsedMessage.response.status).toBe('success');
      expect(parsedMessage.statusCode).toBe(200);
      expect(parsedMessage.durationMs).toBe(45);
    });

    it('should not throw if database insert fails', async () => {
      mockLogModel.create.mockRejectedValueOnce(new Error('DB Connection Timeout'));

      await expect(
        service.logInbound({
          reqBody: {},
          response: {},
          headers: {},
          functionName: 'TestController.failTest',
        }),
      ).resolves.not.toThrow();
    });
  });

  describe('logOutbound', () => {
    it('should save outbound call to logRepository with all 5 required fields', async () => {
      await service.logOutbound({
        timestamp: '2026-11-19T10:05:00.000Z',
        reqBody: { messaging_product: 'whatsapp', to: '123456789' },
        response: { messages: [{ id: 'wamid.123' }] },
        headers: { authorization: 'Bearer meta-token' },
        functionName: 'Meta WhatsApp Cloud API (sendWhatsAppTextMessage)',
        method: 'POST',
        url: 'https://graph.facebook.com/v21.0/12345/messages',
        statusCode: 200,
        durationMs: 150,
      });

      expect(mockLogModel.create).toHaveBeenCalledTimes(1);
      const createArg = mockLogModel.create.mock.calls[0][0];

      expect(createArg.level).toBe('OUTBOUND_API');
      expect(createArg.createdAt).toBe('2026-11-19T10:05:00.000Z');

      const parsedMessage = JSON.parse(createArg.message);
      expect(parsedMessage.timestamp).toBe('2026-11-19T10:05:00.000Z');
      expect(parsedMessage.direction).toBe('OUTBOUND');
      expect(parsedMessage.for_which_function).toBe(
        'Meta WhatsApp Cloud API (sendWhatsAppTextMessage)',
      );
      expect(parsedMessage.function).toBe(
        'Meta WhatsApp Cloud API (sendWhatsAppTextMessage)',
      );
      expect(parsedMessage.method).toBe('POST');
      expect(parsedMessage.url).toBe('https://graph.facebook.com/v21.0/12345/messages');
      expect(parsedMessage.headers.authorization).toBe('[FILTERED]');
      expect(parsedMessage.req_body.to).toBe('123456789');
      expect(parsedMessage.response.messages[0].id).toBe('wamid.123');
      expect(parsedMessage.statusCode).toBe(200);
      expect(parsedMessage.durationMs).toBe(150);
    });

    it('should not throw if database insert fails', async () => {
      mockLogModel.create.mockRejectedValueOnce(new Error('DB Network down'));

      await expect(
        service.logOutbound({
          reqBody: {},
          response: {},
          headers: {},
          functionName: 'ChatBotService.callBotApi',
        }),
      ).resolves.not.toThrow();
    });
  });
});
