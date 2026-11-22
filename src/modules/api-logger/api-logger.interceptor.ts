import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import { ApiLoggerService } from './api-logger.service';
import { randomUUID } from 'crypto';

@Injectable()
export class ApiLoggerInterceptor implements NestInterceptor {
  constructor(private readonly apiLoggerService: ApiLoggerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest();
    const res = http.getResponse();

    const controllerName = context.getClass()?.name || 'UnknownController';
    const handlerName = context.getHandler()?.name || 'unknownHandler';
    const functionName = `${controllerName}.${handlerName}`;

    const timestamp = new Date().toISOString();
    const startTime = Date.now();
    const transactionId =
      (req.headers?.['x-transaction-id'] as string) ||
      (req.headers?.['x-request-id'] as string) ||
      randomUUID();

    const method = req.method;
    const url = req.originalUrl || req.url;
    const headers = req.headers;
    const reqBody = req.body;

    return next.handle().pipe(
      tap((responseBody) => {
        const durationMs = Date.now() - startTime;
        const statusCode = res.statusCode || 200;

        // Async log without awaiting or delaying response
        this.apiLoggerService
          .logInbound({
            timestamp,
            reqBody,
            response: responseBody,
            headers,
            functionName,
            method,
            url,
            statusCode,
            durationMs,
            transactionId,
          })
          .catch(() => {});
      }),
      catchError((err) => {
        const durationMs = Date.now() - startTime;
        const statusCode =
          typeof err.getStatus === 'function' ? err.getStatus() : err.status || 500;
        const errorResponse = err.response || {
          message: err.message,
          error: err.name,
        };

        this.apiLoggerService
          .logInbound({
            timestamp,
            reqBody,
            response: errorResponse,
            headers,
            functionName,
            method,
            url,
            statusCode,
            durationMs,
            transactionId,
          })
          .catch(() => {});

        return throwError(() => err);
      }),
    );
  }
}
