import { ExecutionContext, CallHandler } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { ApiLoggerInterceptor } from './api-logger.interceptor';
import { ApiLoggerService } from './api-logger.service';

describe('ApiLoggerInterceptor', () => {
  let interceptor: ApiLoggerInterceptor;
  let mockApiLoggerService: { logInbound: jest.Mock };

  beforeEach(() => {
    mockApiLoggerService = {
      logInbound: jest.fn().mockResolvedValue(undefined),
    };
    interceptor = new ApiLoggerInterceptor(
      mockApiLoggerService as unknown as ApiLoggerService,
    );
  });

  it('should intercept successful HTTP request and log with function name', (done) => {
    const mockRequest = {
      method: 'POST',
      url: '/chat-activity/webhook',
      originalUrl: '/chat-activity/webhook',
      headers: { 'user-agent': 'TestClient/1.0', authorization: 'Bearer abc' },
      body: { message: 'hello world' },
    };
    const mockResponse = {
      statusCode: 200,
    };

    const mockContext: any = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => mockRequest as any,
        getResponse: () => mockResponse as any,
        getNext: () => ({}) as any,
      }),
      getClass: () => ({ name: 'ChatActivityController' } as any),
      getHandler: () => ({ name: 'processWhatsAppWebhook' } as any),
    };

    const responsePayload = { status: 200, message: 'Received' };
    const mockCallHandler: CallHandler = {
      handle: () => of(responsePayload),
    };

    interceptor.intercept(mockContext as ExecutionContext, mockCallHandler).subscribe({
      next: (val) => {
        expect(val).toEqual(responsePayload);
        expect(mockApiLoggerService.logInbound).toHaveBeenCalledTimes(1);
        const loggedData = mockApiLoggerService.logInbound.mock.calls[0][0];

        expect(loggedData.functionName).toBe(
          'ChatActivityController.processWhatsAppWebhook',
        );
        expect(loggedData.method).toBe('POST');
        expect(loggedData.url).toBe('/chat-activity/webhook');
        expect(loggedData.reqBody).toEqual({ message: 'hello world' });
        expect(loggedData.response).toEqual(responsePayload);
        expect(loggedData.headers).toEqual(mockRequest.headers);
        expect(loggedData.statusCode).toBe(200);
        expect(typeof loggedData.durationMs).toBe('number');
        expect(loggedData.timestamp).toBeDefined();
        done();
      },
    });
  });

  it('should intercept failed HTTP request, log error details, and rethrow', (done) => {
    const mockRequest = {
      method: 'GET',
      url: '/users/999',
      headers: {},
      body: {},
    };
    const mockResponse = {
      statusCode: 404,
    };

    const mockContext: any = {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => mockRequest as any,
        getResponse: () => mockResponse as any,
        getNext: () => ({}) as any,
      }),
      getClass: () => ({ name: 'UserController' } as any),
      getHandler: () => ({ name: 'getUser' } as any),
    };

    const errorToThrow = {
      status: 404,
      getStatus: () => 404,
      response: { message: 'User not found' },
      message: 'Not found',
      name: 'NotFoundException',
    };

    const mockCallHandler: CallHandler = {
      handle: () => throwError(() => errorToThrow),
    };

    interceptor.intercept(mockContext as ExecutionContext, mockCallHandler).subscribe({
      error: (err) => {
        expect(err).toBe(errorToThrow);
        expect(mockApiLoggerService.logInbound).toHaveBeenCalledTimes(1);
        const loggedData = mockApiLoggerService.logInbound.mock.calls[0][0];

        expect(loggedData.functionName).toBe('UserController.getUser');
        expect(loggedData.statusCode).toBe(404);
        expect(loggedData.response).toEqual({ message: 'User not found' });
        done();
      },
    });
  });

  it('should ignore non-HTTP execution contexts', (done) => {
    const mockContext: any = {
      getType: () => 'rpc',
    };
    const mockCallHandler: CallHandler = {
      handle: () => of('rpc-result'),
    };

    interceptor.intercept(mockContext as ExecutionContext, mockCallHandler).subscribe({
      next: (val) => {
        expect(val).toBe('rpc-result');
        expect(mockApiLoggerService.logInbound).not.toHaveBeenCalled();
        done();
      },
    });
  });
});
