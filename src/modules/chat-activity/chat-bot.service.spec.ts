import { Test, TestingModule } from '@nestjs/testing';
import {
  ChatBotService,
  CHATBOT_REDIS_TOKEN_KEY,
  CHATBOT_TOKEN_TTL_SECONDS,
} from './chat-bot.service';
import { REDIS_CONNECTION } from '@config/constants';
import axios from 'axios';

jest.mock('axios');
jest.mock('@config/winstonLog', () => ({
  winstonLog: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('ChatBotService', () => {
  let service: ChatBotService;

  const mockRedisClient = {
    get: jest.fn(),
    setEx: jest.fn(),
    del: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    (ChatBotService as any).tokenCache = null;
    process.env.CHATBOT_BASE_URL = 'https://api.necbot.com';
    process.env.CHATBOT_USERNAME = 'nec-engagement';
    process.env.CHATBOT_PASSWORD = '6sZzS0ICpguS0yvGlh1JwUCL';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatBotService,
        {
          provide: REDIS_CONNECTION,
          useValue: mockRedisClient,
        },
      ],
    }).compile();

    service = module.get<ChatBotService>(ChatBotService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('botLogin', () => {
    it('should authenticate against {CHATBOT_BASE_URL}/login and save the token in Redis for 1 day (86400s)', async () => {
      const mockLoginResponse = {
        token: 'mock-jwt-token-xyz',
        token_type: 'Bearer',
        expires_in: 86400,
      };

      mockedAxios.post.mockResolvedValueOnce({
        status: 200,
        data: mockLoginResponse,
      } as any);

      const result = await service.botLogin();

      expect(mockedAxios.post).toHaveBeenCalledWith(
        'https://api.necbot.com/login',
        {
          username: 'nec-engagement',
          password: '6sZzS0ICpguS0yvGlh1JwUCL',
        },
        expect.objectContaining({
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      // Verify token saved in Redis for 1 day (86400 seconds)
      expect(mockRedisClient.setEx).toHaveBeenCalledWith(
        CHATBOT_REDIS_TOKEN_KEY,
        CHATBOT_TOKEN_TTL_SECONDS,
        JSON.stringify({
          token: 'mock-jwt-token-xyz',
          token_type: 'Bearer',
        }),
      );

      expect(result).toEqual({
        token: 'mock-jwt-token-xyz',
        token_type: 'Bearer',
        expires_in: 86400,
      });

      // Verify in-memory cache was also set
      const cached = (ChatBotService as any).tokenCache;
      expect(cached).toBeDefined();
      expect(cached.token).toBe('mock-jwt-token-xyz');
    });

    it('should directly save a given token in Redis for 1 day when token is provided in credentials', async () => {
      const result = await service.botLogin({
        token: 'direct-provided-jwt-token',
      });

      expect(mockedAxios.post).not.toHaveBeenCalled();

      // Verify saved in Redis for 1 day
      expect(mockRedisClient.setEx).toHaveBeenCalledWith(
        CHATBOT_REDIS_TOKEN_KEY,
        CHATBOT_TOKEN_TTL_SECONDS,
        JSON.stringify({
          token: 'direct-provided-jwt-token',
          token_type: 'Bearer',
        }),
      );

      expect(result).toEqual({
        token: 'direct-provided-jwt-token',
        token_type: 'Bearer',
        expires_in: 86400,
      });
    });

    it('should support custom credentials passed via argument', async () => {
      mockedAxios.post.mockResolvedValueOnce({
        status: 200,
        data: { token: 'custom-token', token_type: 'Bearer', expires_in: 3600 },
      } as any);

      const result = await service.botLogin({
        username: 'custom-user',
        password: 'custom-password',
      });

      expect(mockedAxios.post).toHaveBeenCalledWith(
        'https://api.necbot.com/login',
        {
          username: 'custom-user',
          password: 'custom-password',
        },
        expect.any(Object),
      );
      expect(mockRedisClient.setEx).toHaveBeenCalledWith(
        CHATBOT_REDIS_TOKEN_KEY,
        CHATBOT_TOKEN_TTL_SECONDS,
        JSON.stringify({
          token: 'custom-token',
          token_type: 'Bearer',
        }),
      );
      expect(result.token).toBe('custom-token');
    });

    it('should throw error when login endpoint fails', async () => {
      mockedAxios.post.mockRejectedValueOnce(new Error('Invalid credentials'));

      await expect(service.botLogin()).rejects.toThrow('Invalid credentials');
    });
  });

  describe('getValidToken & Redis pulling', () => {
    it('should pull token from Redis when present without calling login endpoint', async () => {
      mockRedisClient.get.mockResolvedValueOnce(
        JSON.stringify({
          token: 'redis-cached-token-123',
          token_type: 'Bearer',
        }),
      );

      const result = await service.getValidToken();

      expect(mockRedisClient.get).toHaveBeenCalledWith(CHATBOT_REDIS_TOKEN_KEY);
      expect(result.token).toBe('redis-cached-token-123');
      expect(result.tokenType).toBe('Bearer');
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('should pull raw string token from Redis if stored without JSON wrapper', async () => {
      mockRedisClient.get.mockResolvedValueOnce('raw-redis-jwt-token');

      const result = await service.getValidToken();

      expect(mockRedisClient.get).toHaveBeenCalledWith(CHATBOT_REDIS_TOKEN_KEY);
      expect(result.token).toBe('raw-redis-jwt-token');
      expect(result.tokenType).toBe('Bearer');
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('should perform login and store in Redis when Redis has no token', async () => {
      mockRedisClient.get.mockResolvedValueOnce(null);

      mockedAxios.post.mockResolvedValueOnce({
        status: 200,
        data: { token: 'new-login-token', token_type: 'Bearer', expires_in: 86400 },
      } as any);

      const result = await service.getValidToken();

      expect(mockRedisClient.get).toHaveBeenCalledWith(CHATBOT_REDIS_TOKEN_KEY);
      expect(mockedAxios.post).toHaveBeenCalledWith(
        'https://api.necbot.com/login',
        expect.any(Object),
        expect.any(Object),
      );
      expect(mockRedisClient.setEx).toHaveBeenCalledWith(
        CHATBOT_REDIS_TOKEN_KEY,
        CHATBOT_TOKEN_TTL_SECONDS,
        JSON.stringify({
          token: 'new-login-token',
          token_type: 'Bearer',
        }),
      );
      expect(result.token).toBe('new-login-token');
    });
  });

  describe('callBotApi', () => {
    it('should pull token from Redis and attach to Authorization header when calling bot chat API', async () => {
      // 1. Mock Redis returning valid token
      mockRedisClient.get.mockResolvedValueOnce(
        JSON.stringify({
          token: 'redis-token-abc',
          token_type: 'Bearer',
        }),
      );

      // 2. Mock bot chat API reply
      const mockPayload = {
        message: 'customer text here',
        session_id: 'your-conversation-id',
        language: 'en',
      };
      const mockBotReply = {
        success: true,
        answer: 'text to send to the customer on WhatsApp',
        confidence: 90,
        session_id: 'your-conversation-id',
      };
      mockedAxios.post.mockResolvedValueOnce({
        status: 200,
        data: mockBotReply,
      } as any);

      const result = await service.callBotApi(mockPayload);

      // Verify token was pulled from Redis
      expect(mockRedisClient.get).toHaveBeenCalledWith(CHATBOT_REDIS_TOKEN_KEY);

      // Verify no login was needed
      expect(mockedAxios.post).toHaveBeenCalledTimes(1);
      expect(mockedAxios.post).toHaveBeenCalledWith(
        'https://api.necbot.com/chat',
        mockPayload,
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer redis-token-abc',
            'Content-Type': 'application/json',
          }),
        }),
      );

      expect(result).toEqual(mockBotReply);
    });

    it('should delete token from Redis and re-login on 401 Unauthorized', async () => {
      // 1. Redis has stale token
      mockRedisClient.get.mockResolvedValueOnce(
        JSON.stringify({
          token: 'stale-token',
          token_type: 'Bearer',
        }),
      );

      // 2. First callBotApi returns 401
      const error401: any = new Error('Unauthorized');
      error401.response = { status: 401 };
      mockedAxios.post.mockRejectedValueOnce(error401);

      // 3. Re-login call succeeds with fresh token
      mockedAxios.post.mockResolvedValueOnce({
        status: 200,
        data: { token: 'fresh-token-456', token_type: 'Bearer', expires_in: 86400 },
      } as any);

      // 4. Retry bot chat call succeeds
      mockedAxios.post.mockResolvedValueOnce({
        status: 200,
        data: { success: true },
      } as any);

      const result = await service.callBotApi({
        message: 'hello',
        session_id: 'sess-1',
      });

      // Verify token deleted from Redis on 401
      expect(mockRedisClient.del).toHaveBeenCalledWith(CHATBOT_REDIS_TOKEN_KEY);

      // Verify new token saved to Redis
      expect(mockRedisClient.setEx).toHaveBeenCalledWith(
        CHATBOT_REDIS_TOKEN_KEY,
        CHATBOT_TOKEN_TTL_SECONDS,
        JSON.stringify({
          token: 'fresh-token-456',
          token_type: 'Bearer',
        }),
      );

      expect(result).toEqual({ success: true });
      expect(mockedAxios.post).toHaveBeenCalledTimes(3);
    });
  });
});
