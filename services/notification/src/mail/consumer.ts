import { Injectable } from '@nestjs/common';
import { context, SpanKind, trace } from '@opentelemetry/api';
import { logger } from '../common/logger';
import { consumerEvents, consumerSeconds } from '../kafka/consumer-metrics';
import { contextFromHeaders, type Envelope } from '../kafka/envelope';
import { NotificationService } from './notification.service';

export const GROUP = 'notification-mailer';
export const TOPICS = ['reservation.confirmed', 'reservation.cancelled', 'payment.refunded'];

@Injectable()
export class MailConsumer {
  constructor(private readonly svc: NotificationService) {}

  async handle(topic: string, value: Buffer | null, headers: Record<string, unknown>) {
    if (!value) return;
    let env: Envelope<Record<string, any>>;
    try {
      env = JSON.parse(value.toString());
    } catch {
      consumerEvents.labels(topic, 'error').inc();
      return;
    }
    const ctx = contextFromHeaders(headers);
    const span = trace.getTracer('notification').startSpan(`consume ${topic}`, { kind: SpanKind.CONSUMER }, ctx);
    const end = consumerSeconds.labels(topic).startTimer();
    try {
      for (let i = 1; ; i++) {
        try {
          const r = await context.with(trace.setSpan(ctx, span), () => this.svc.handle(env));
          consumerEvents.labels(topic, r === 'duplicate' ? 'skipped_duplicate' : r === 'dlq' ? 'error' : 'ok').inc();
          return;
        } catch (e) {
          // DB·Kafka 장애 등: 같은 메시지를 다시 처리(오프셋은 처리 뒤 커밋)
          logger.warn({ topic, event_id: env.id, attempt: i, err: String(e) }, '이벤트 처리 실패, 재시도');
          await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** i, 15_000)));
        }
      }
    } finally {
      end();
      span.end();
    }
  }
}
