import { Injectable, Inject, Logger } from '@nestjs/common';
import { LOG_REPOSITORY } from '@config/constants';
import { LogModel } from '@models/logs.model';
import { randomUUID } from 'crypto';

export interface LogInboundParams {
  timestamp?: string;
  reqBody: any;
  response: any;
  headers: any;
  functionName: string;
  method?: string;
  url?: string;
  statusCode?: number;
  durationMs?: number;
  transactionId?: string;
}

export interface LogOutboundParams {
  timestamp?: string;
  reqBody: any;
  response: any;
  headers: any;
  functionName: string;
  method?: string;
  url?: string;
  statusCode?: number;
  durationMs?: number;
  transactionId?: string;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'newpassword',
  'pass',
  'token',
  'access_token',
  'authorization',
  'secret',
  'client_secret',
  'apikey',
  'api_key',
  'cookie',
  'set-cookie',
  'creditcard',
  'credit_card',
]);

@Injectable()
export class ApiLoggerService {
  private readonly logger = new Logger(ApiLoggerService.name);

  constructor(
    @Inject(LOG_REPOSITORY)
    private readonly logRepository: typeof LogModel,
  ) {}

  /**
   * Recursively mask sensitive fields (passwords, tokens, keys)
   */
  public maskData(data: any, seen = new WeakSet()): any {
    if (data === null || data === undefined) {
      return data;
    }

    if (typeof data === 'string') {
      try {
        const parsed = JSON.parse(data);
        if (typeof parsed === 'object' && parsed !== null) {
          return JSON.stringify(this.maskData(parsed, seen));
        }
      } catch {
        // Not a JSON string, return as-is
      }
      return data;
    }

    if (typeof data !== 'object') {
      return data;
    }

    if (seen.has(data)) {
      return '[Circular]';
    }
    seen.add(data);

    if (Array.isArray(data)) {
      return data.map((item) => this.maskData(item, seen));
    }

    const masked: Record<string, any> = {};
    for (const [key, value] of Object.entries(data)) {
      const lowerKey = key.toLowerCase();
      if (SENSITIVE_KEYS.has(lowerKey)) {
        masked[key] = '[FILTERED]';
      } else {
        masked[key] = this.maskData(value, seen);
      }
    }
    return masked;
  }

  /**
   * Specifically mask sensitive HTTP headers
   */
  public maskHeaders(headers: any): Record<string, any> {
    if (!headers || typeof headers !== 'object') {
      return {};
    }
    const masked: Record<string, any> = {};
    for (const [key, value] of Object.entries(headers)) {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey === 'authorization' ||
        lowerKey === 'cookie' ||
        lowerKey === 'set-cookie' ||
        lowerKey === 'x-api-key' ||
        lowerKey === 'proxy-authorization'
      ) {
        masked[key] = '[FILTERED]';
      } else {
        masked[key] = value;
      }
    }
    return masked;
  }

  /**
   * Log an incoming API call from outside this service
   */
  async logInbound(params: LogInboundParams): Promise<void> {
    const timestamp = params.timestamp || new Date().toISOString();
    const transactionId = params.transactionId || randomUUID();

    const logPayload = {
      timestamp,
      direction: 'INBOUND',
      for_which_function: params.functionName,
      function: params.functionName,
      method: params.method || 'UNKNOWN',
      url: params.url || '',
      headers: this.maskHeaders(params.headers),
      req_body: this.maskData(params.reqBody),
      response: this.maskData(params.response),
      statusCode: params.statusCode,
      durationMs: params.durationMs,
    };

    try {
      await this.logRepository.create(
        {
          level: 'INBOUND_API',
          message: JSON.stringify(logPayload),
          createdAt: timestamp,
          appname: process.env.SERVICE_NAME || 'nec_bot',
          transactionid: transactionId,
        },
        { logging: false },
      );
    } catch (error) {
      this.logger.warn(`Failed to write inbound log to database: ${error?.message || error}`);
    }
  }

  /**
   * Log an outbound API call going outside this service
   */
  async logOutbound(params: LogOutboundParams): Promise<void> {
    const timestamp = params.timestamp || new Date().toISOString();
    const transactionId = params.transactionId || randomUUID();

    const logPayload = {
      timestamp,
      direction: 'OUTBOUND',
      for_which_function: params.functionName,
      function: params.functionName,
      method: params.method || 'UNKNOWN',
      url: params.url || '',
      headers: this.maskHeaders(params.headers),
      req_body: this.maskData(params.reqBody),
      response: this.maskData(params.response),
      statusCode: params.statusCode,
      durationMs: params.durationMs,
    };

    try {
      await this.logRepository.create(
        {
          level: 'OUTBOUND_API',
          message: JSON.stringify(logPayload),
          createdAt: timestamp,
          appname: process.env.SERVICE_NAME || 'nec_bot',
          transactionid: transactionId,
        },
        { logging: false },
      );
    } catch (error) {
      this.logger.warn(`Failed to write outbound log to database: ${error?.message || error}`);
    }
  }
}
