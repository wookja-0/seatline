import { Injectable } from '@nestjs/common';
import { context, SpanKind, trace } from '@opentelemetry/api';
import { logger } from '../common/logger';
import { consumerEvents, consumerSeconds } from '../kafka/consumer-metrics';
import { contextFromHeaders, type Envelope } from '../kafka/envelope';
import { CancelledData, HeldData, PaymentsService, RefundRequestedData } from './payments.service';

export const TOPICS = ['reservation.held', 'reservation.cancelled', 'payment.refund-requested'];
export const GROUP = 'payment-projection';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 컨슈머 그룹 payment-projection. 실패하면 지수 백오프로 재시도(파티션 순서 유지).
@Injectable()
export class PaymentConsumer {
  constructor(private readonly payments: PaymentsService) {}

  async dispatch(env: Envelope): Promise<boolean> {
    switch (env.type) {
      case 'reservation.held':
        return this.payments.onHeld(env.id, env.data as HeldData);
      case 'reservation.cancelled':
        return this.payments.onCancelled(env.id, env.data as CancelledData);
      case 'payment.refund-requested':
        return this.payments.onRefundRequested(env.id, env.data as RefundRequestedData);
      default:
        return false;
    }
  }

  async handle(topic: string, value: Buffer | null, headers: Record<string, unknown>, maxAttempts = 8): Promise<void> {
    if (!value) return;
    let env: Envelope;
    try {
      env = JSON.parse(value.toString());
    } catch {
      logger.warn({ topic }, '잘못된 이벤트');
      consumerEvents.labels(topic, 'error').inc();
      return;
    }
    const ctx = contextFromHeaders(headers);
    const span = trace.getTracer('payment').startSpan(`consume ${topic}`, { kind: SpanKind.CONSUMER }, ctx);
    const end = consumerSeconds.labels(topic).startTimer();
    try {
      for (let i = 1; ; i++) {
        try {
          const done = await context.with(trace.setSpan(ctx, span), () => this.dispatch(env));
          consumerEvents.labels(topic, done ? 'ok' : 'skipped_duplicate').inc();
          return;
        } catch (e) {
          logger.warn({ topic, event_id: env.id, attempt: i, err: String(e) }, '이벤트 처리 실패, 재시도');
          if (i >= maxAttempts) {
            consumerEvents.labels(topic, 'error').inc();
            span.recordException(e as Error);
            throw e;
          }
          await sleep(Math.min(200 * 2 ** i, 10_000));
        }
      }
    } finally {
      end();
      span.end();
    }
  }
}
