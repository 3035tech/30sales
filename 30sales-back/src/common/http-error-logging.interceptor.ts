import { HttpException, Injectable, Logger, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { catchError, throwError, type Observable } from 'rxjs';
import { requestContext } from './request-context';
import { safeErrorDiagnostics } from './safe-error-diagnostics';

function stableHttpErrorCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const response = error.getResponse();
  if (typeof response !== 'object' || response === null || !('code' in response)) return undefined;
  const code = response.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code) ? code : undefined;
}

@Injectable()
export class HttpErrorLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(HttpErrorLoggingInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    return next.handle().pipe(catchError((error: unknown) => {
      const statusCode = error instanceof HttpException ? error.getStatus() : 500;
      if (statusCode >= 500) {
        const route = request.route?.path;
        const applicationErrorCode = stableHttpErrorCode(error);
        this.logger.error(JSON.stringify({
          event: 'http_request_failed',
          method: request.method,
          route: typeof route === 'string' ? `${request.baseUrl}${route}` : 'unmatched_route',
          statusCode,
          correlationId: requestContext.getStore()?.correlationId ?? null,
          ...(applicationErrorCode ? { applicationErrorCode } : {}),
          ...safeErrorDiagnostics(error),
        }));
      }
      return throwError(() => error);
    }));
  }
}
