import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { logger } from './logger';

// 오류 형식: { error: { code, message, details? } } (docs/api.md)
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(message, status);
  }
}

const DEFAULT_CODES: Record<number, [string, string]> = {
  400: ['VALIDATION_FAILED', '입력값을 확인해 주세요.'],
  401: ['UNAUTHENTICATED', '로그인이 필요해요.'],
  403: ['FORBIDDEN', '권한이 없어요.'],
  404: ['NOT_FOUND', '찾을 수 없어요.'],
  405: ['NOT_FOUND', '찾을 수 없어요.'],
  413: ['VALIDATION_FAILED', '요청이 너무 커요.'],
  415: ['VALIDATION_FAILED', '지원하지 않는 형식이에요.'],
  429: ['RATE_LIMITED', '요청이 너무 많아요.'],
};

export function errorBody(code: string, message: string, details?: Record<string, unknown>) {
  return { error: details ? { code, message, details } : { code, message } };
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (exception instanceof AppError) {
      for (const [k, v] of Object.entries(exception.headers ?? {})) reply.header(k, v);
      reply.status(exception.getStatus()).send(errorBody(exception.code, exception.message, exception.details));
      return;
    }
    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    if (exception instanceof HttpException) status = exception.getStatus();
    else if (typeof (exception as any)?.statusCode === 'number') status = (exception as any).statusCode; // fastify 오류
    const known = DEFAULT_CODES[status];
    if (status >= 500 || !known) {
      logger.error({ err: errString(exception) }, 'unhandled error');
      reply.status(500).send(errorBody('INTERNAL', '잠시 문제가 생겼어요.'));
      return;
    }
    reply.status(status === 405 ? 404 : status).send(errorBody(known[0], known[1]));
  }
}

function errString(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}
