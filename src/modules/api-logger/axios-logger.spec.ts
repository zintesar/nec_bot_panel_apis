import axios from 'axios';
import {
  findCallerFunctionFromStack,
  resolveOutboundFunctionName,
  setupAxiosLogging,
} from './axios-logger';
import { ApiLoggerService } from './api-logger.service';

describe('AxiosLogger', () => {
  describe('findCallerFunctionFromStack', () => {
    it('should find the caller function outside of axios/node_modules', () => {
      const mockStack = `Error
    at Axios.request (/home/user/app/node_modules/axios/lib/core/Axios.js:45:10)
    at Axios.<computed> (/home/user/app/node_modules/axios/lib/core/Axios.js:150:17)
    at ChatBotService.botLogin (/home/user/app/src/modules/chat-activity/chat-bot.service.ts:50:26)
    at processTicksAndRejections (node:internal/process/task_queues:105:5)`;

      const caller = findCallerFunctionFromStack(mockStack);
      expect(caller).toBe('ChatBotService.botLogin');
    });

    it('should return null if no caller outside node_modules is found', () => {
      const internalStack = `Error
    at Axios.request (/home/user/app/node_modules/axios/lib/core/Axios.js:45:10)
    at Object.<anonymous> (/home/user/app/node_modules/something/index.js:10:5)`;

      const caller = findCallerFunctionFromStack(internalStack);
      expect(caller).toBeNull();
    });
  });

  describe('resolveOutboundFunctionName', () => {
    it('should prioritize config.callerFunction', () => {
      const fn = resolveOutboundFunctionName({
        callerFunction: 'CustomService.customMethod',
        url: 'https://example.com',
      });
      expect(fn).toBe('CustomService.customMethod');
    });

    it('should use x-caller-function header if present', () => {
      const fn = resolveOutboundFunctionName({
        headers: { 'x-caller-function': 'HeaderService.headerMethod' },
        url: 'https://example.com',
      });
      expect(fn).toBe('HeaderService.headerMethod');
    });

    it('should identify WhatsApp Cloud API endpoint', () => {
      const fn = resolveOutboundFunctionName({
        url: 'https://graph.facebook.com/v21.0/12345/messages',
      });
      expect(fn).toBe('Meta WhatsApp Cloud API (sendWhatsAppTextMessage)');
    });

    it('should identify ChatBot botLogin endpoint', () => {
      const fn = resolveOutboundFunctionName({
        url: 'https://api.necbot.com/auth/login',
      });
      expect(fn).toBe('ChatBotService.botLogin');
    });

    it('should identify ChatBot callBotApi endpoint', () => {
      const fn = resolveOutboundFunctionName({
        url: 'https://api.necbot.com/chat',
      });
      expect(fn).toBe('ChatBotService.callBotApi');
    });

    it('should fallback to method and url for unknown endpoints', () => {
      const fn = resolveOutboundFunctionName({
        method: 'get',
        url: 'https://jsonplaceholder.typicode.com/todos/1',
      });
      expect(fn).toBe('ExternalApi (GET https://jsonplaceholder.typicode.com/todos/1)');
    });
  });

  describe('setupAxiosLogging interceptors', () => {
    let mockApiLoggerService: { logOutbound: jest.Mock };
    let testAxiosInstance: any;

    beforeEach(() => {
      mockApiLoggerService = {
        logOutbound: jest.fn().mockResolvedValue(undefined),
      };
      testAxiosInstance = axios.create();
    });

    it('should log outbound response when request succeeds', async () => {
      setupAxiosLogging(
        mockApiLoggerService as unknown as ApiLoggerService,
        testAxiosInstance,
      );

      // Mock adapter to return success
      testAxiosInstance.defaults.adapter = async (config) => {
        return {
          data: { status: 'ok', token: 'mock-bot-token' },
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          config,
        };
      };

      const res = await testAxiosInstance.post('https://api.necbot.com/auth/login', {
        username: 'botuser',
      });

      expect(res.data).toEqual({ status: 'ok', token: 'mock-bot-token' });
      expect(mockApiLoggerService.logOutbound).toHaveBeenCalledTimes(1);

      const logged = mockApiLoggerService.logOutbound.mock.calls[0][0];
      expect(logged.functionName).toBe('ChatBotService.botLogin');
      expect(logged.method).toBe('POST');
      expect(logged.url).toBe('https://api.necbot.com/auth/login');
      expect(logged.reqBody).toEqual({ username: 'botuser' });
      expect(logged.response).toEqual({ status: 'ok', token: 'mock-bot-token' });
      expect(logged.statusCode).toBe(200);
      expect(typeof logged.durationMs).toBe('number');
      expect(logged.timestamp).toBeDefined();
    });

    it('should log outbound error when request fails', async () => {
      setupAxiosLogging(
        mockApiLoggerService as unknown as ApiLoggerService,
        testAxiosInstance,
      );

      // Mock adapter to throw error with response
      testAxiosInstance.defaults.adapter = async (config) => {
        const error: any = new Error('Request failed with status code 401');
        error.config = config;
        error.response = {
          data: { error: 'Unauthorized token' },
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
        };
        throw error;
      };

      await expect(
        testAxiosInstance.get('https://api.necbot.com/chat'),
      ).rejects.toThrow();

      expect(mockApiLoggerService.logOutbound).toHaveBeenCalledTimes(1);
      const logged = mockApiLoggerService.logOutbound.mock.calls[0][0];

      expect(logged.functionName).toBe('ChatBotService.callBotApi');
      expect(logged.statusCode).toBe(401);
      expect(logged.response).toEqual({ error: 'Unauthorized token' });
    });
  });
});
