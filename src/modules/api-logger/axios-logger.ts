import axios, { AxiosInstance, InternalAxiosRequestConfig, AxiosResponse } from 'axios';
import { ApiLoggerService } from './api-logger.service';

/**
 * Parses the synchronous stack trace to detect the calling class & method
 */
export function findCallerFunctionFromStack(stack: string): string | null {
  if (!stack) return null;
  const lines = stack.split('\n');
  for (const line of lines) {
    if (
      line.includes('axios') ||
      line.includes('axios-logger') ||
      line.includes('node_modules') ||
      line.includes('node:internal')
    ) {
      continue;
    }
    const match = line.match(/at\s+(?:async\s+)?([A-Za-z0-9_$.<>]+)\s+\(/);
    if (match && match[1] && !match[1].startsWith('Object.') && !match[1].startsWith('process.')) {
      return match[1];
    }
  }
  return null;
}

/**
 * Resolves a readable function/endpoint identifier for the outbound call
 */
export function resolveOutboundFunctionName(
  config: InternalAxiosRequestConfig | any,
): string {
  if (config?.callerFunction) {
    return config.callerFunction;
  }
  if (config?.headers?.['x-caller-function']) {
    return String(config.headers['x-caller-function']);
  }
  if (config?.metadata?.callerFunction) {
    return config.metadata.callerFunction;
  }

  const url = config?.url || '';
  if (url.includes('graph.facebook.com') && url.includes('messages')) {
    return 'Meta WhatsApp Cloud API (sendWhatsAppTextMessage)';
  }
  if (url.includes('graph.facebook.com')) {
    return 'Meta WhatsApp Cloud API';
  }
  if (url.includes('/auth/login') || url.includes('/login')) {
    return 'ChatBotService.botLogin';
  }
  if (url.includes('/chat') || url.includes('api.necbot.com')) {
    return 'ChatBotService.callBotApi';
  }

  const method = config?.method?.toUpperCase() || 'REQUEST';
  return `ExternalApi (${method} ${url})`;
}

function parsePayload(data: any): any {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data);
    } catch {
      return data;
    }
  }
  return data;
}

/**
 * Sets up global outbound API request & response interceptors on Axios
 */
export function setupAxiosLogging(
  apiLoggerService: ApiLoggerService,
  targetAxios: AxiosInstance = axios,
): void {
  // Prevent duplicate interceptor registration
  if ((targetAxios as any).__api_logging_initialized) {
    return;
  }
  (targetAxios as any).__api_logging_initialized = true;

  // Request interceptor
  targetAxios.interceptors.request.use(
    (config: InternalAxiosRequestConfig | any) => {
      const callerFromStack = findCallerFunctionFromStack(new Error().stack || '');
      config.metadata = {
        startTime: Date.now(),
        timestamp: new Date().toISOString(),
        callerFunction: callerFromStack,
      };
      return config;
    },
    (error) => {
      return Promise.reject(error);
    },
  );

  // Response interceptor
  targetAxios.interceptors.response.use(
    (response: AxiosResponse) => {
      const { config } = response;
      const metadata = (config as any)?.metadata || {};
      const durationMs = metadata.startTime ? Date.now() - metadata.startTime : 0;
      const timestamp = metadata.timestamp || new Date().toISOString();
      const functionName = resolveOutboundFunctionName(config);

      apiLoggerService
        .logOutbound({
          timestamp,
          reqBody: parsePayload(config.data),
          response: parsePayload(response.data),
          headers: config.headers,
          functionName,
          method: config.method?.toUpperCase(),
          url: config.url,
          statusCode: response.status,
          durationMs,
        })
        .catch(() => {});

      return response;
    },
    (error) => {
      const config = error.config || {};
      const metadata = config.metadata || {};
      const durationMs = metadata.startTime ? Date.now() - metadata.startTime : 0;
      const timestamp = metadata.timestamp || new Date().toISOString();
      const functionName = resolveOutboundFunctionName(config);

      const errorResponse =
        error.response?.data || {
          message: error.message,
          code: error.code,
        };
      const statusCode = error.response?.status || 500;

      apiLoggerService
        .logOutbound({
          timestamp,
          reqBody: parsePayload(config.data),
          response: parsePayload(errorResponse),
          headers: config.headers,
          functionName,
          method: config.method?.toUpperCase(),
          url: config.url,
          statusCode,
          durationMs,
        })
        .catch(() => {});

      return Promise.reject(error);
    },
  );
}
