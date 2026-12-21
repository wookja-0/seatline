import { trace } from '@opentelemetry/api';
import { LoggerService } from '@nestjs/common';
import pino from 'pino';
import { nowKst } from './time';

// JSON 로그: ts(KST), level, service, trace_id, span_id, msg (docs/observability.md)
export const logger = pino(
  {
    level: process.env.LOG_LEVEL ?? 'info',
    base: { service: process.env.SERVICE_NAME ?? 'notification' },
    messageKey: 'msg',
    timestamp: () => `,"ts":"${nowKst()}"`,
    formatters: { level: (label) => ({ level: label }) },
    mixin() {
      const ctx = trace.getActiveSpan()?.spanContext();
      return ctx ? { trace_id: ctx.traceId, span_id: ctx.spanId } : { trace_id: '' };
    },
  },
  // 동기 출력: process.exit 직전 fatal 로그도 남게
  pino.destination({ dest: 1, sync: true }),
);

export class NestPinoLogger implements LoggerService {
  log(message: unknown, context?: string) {
    logger.info({ context }, String(message));
  }
  error(message: unknown, trace?: string, context?: string) {
    logger.error({ context, stack: trace }, String(message));
  }
  warn(message: unknown, context?: string) {
    logger.warn({ context }, String(message));
  }
  debug(message: unknown, context?: string) {
    logger.debug({ context }, String(message));
  }
  verbose(message: unknown, context?: string) {
    logger.trace({ context }, String(message));
  }
}
