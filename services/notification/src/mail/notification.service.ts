// 이벤트 → 메일(docs/notification.md "처리 순서와 멱등성"). 같은 이벤트는 최대 1통, 3회 재시도 후 DLQ.
import { Inject, Injectable } from '@nestjs/common';
import { Counter } from 'prom-client';
import { CONFIG, Config } from '../config';
import { logger } from '../common/logger';
import { registry } from '../common/metrics';
import { nowKst } from '../common/time';
import { envelope, type Envelope } from '../kafka/envelope';
import { KafkaService, type Producer } from '../kafka/kafka.service';
import { PrismaService } from '../prisma.service';
import { decideMail, type MailType } from './decide';
import { SmtpMailer, type Mailer } from './mailer';
import { renderMail } from './render';
import { UserClient, UserNotFound } from './user-client';

export const sent = new Counter({
  name: 'notification_sent_total',
  help: '보낸 메일',
  labelNames: ['mail_type'],
  registers: [registry],
});
export const failed = new Counter({
  name: 'notification_failed_total',
  help: '메일 실패',
  labelNames: ['reason'],
  registers: [registry],
});
export const dlq = new Counter({ name: 'notification_dlq_total', help: 'DLQ로 보낸 수', registers: [registry] });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type Outcome = 'sent' | 'skipped' | 'duplicate' | 'dlq';

@Injectable()
export class NotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserClient,
    @Inject(SmtpMailer) private readonly mailer: Mailer,
    @Inject(KafkaService) private readonly producer: Producer,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  sleep = sleep;

  private async markProcessed(id: string) {
    await this.prisma.$executeRaw`INSERT INTO processed_events (id) VALUES (${id}::uuid) ON CONFLICT DO NOTHING`;
  }

  async handle(env: Envelope<Record<string, any>>): Promise<Outcome> {
    if (await this.prisma.processedEvent.findUnique({ where: { id: env.id } })) return 'duplicate';
    const type = decideMail(env.type, env.data);
    if (!type) {
      await this.markProcessed(env.id);
      return 'skipped';
    }
    if (await this.prisma.sentMail.findUnique({ where: { eventId: env.id } })) {
      await this.markProcessed(env.id);
      return 'duplicate';
    }
    let lastErr = '';
    const delays = this.config.retryDelaysMs;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      if (attempt > 0) await this.sleep(delays[attempt - 1]); // 지수 백오프 1·4·16초
      try {
        const user = await this.users.get(env.data.userId);
        const mail = renderMail(type, env.data, this.config.publicBaseUrl);
        const messageId = await this.mailer.send(user.email, mail, type, env.id);
        await this.prisma.$transaction(async (tx) => {
          await tx.sentMail.create({ data: { eventId: env.id, mailType: type, toEmail: user.email, messageId } });
          await tx.$executeRaw`INSERT INTO processed_events (id) VALUES (${env.id}::uuid) ON CONFLICT DO NOTHING`;
        });
        sent.labels(type).inc();
        logger.info({ event_id: env.id, mail_type: type, reservation_id: env.data.reservationId }, 'mail sent');
        void this.slack(type, env.data);
        return 'sent';
      } catch (e) {
        if (e instanceof UserNotFound) {
          // 수신자가 없으면 재시도하지 않고 DLQ(N6)
          failed.labels('USER_NOT_FOUND').inc();
          await this.toDlq(env, 'USER_NOT_FOUND', 1);
          return 'dlq';
        }
        lastErr = e instanceof Error ? e.message : String(e);
        failed.labels('SEND_FAILED').inc();
        logger.warn({ event_id: env.id, mail_type: type, attempt: attempt + 1, err: lastErr }, '메일 발송 실패');
      }
    }
    await this.toDlq(env, lastErr || 'SEND_FAILED', delays.length);
    return 'dlq';
  }

  /** notification.dlq 에 원본 + error, attempts, failedAt. inbox에 기록해 파티션이 막히지 않게 한다 */
  private async toDlq(env: Envelope, error: string, attempts: number) {
    const d = envelope('notification.dlq', { original: env, error, attempts, failedAt: nowKst() });
    await this.producer.send([
      {
        topic: 'notification.dlq',
        key: env.id,
        value: JSON.stringify(d),
        headers: { 'content-type': 'application/json' },
      },
    ]);
    await this.markProcessed(env.id);
    dlq.inc();
    logger.error({ event_id: env.id, error, attempts }, 'notification.dlq 로 보냄');
  }

  private async slack(type: MailType, d: Record<string, any>) {
    if (!this.config.slackWebhookUrl || (type !== 'M1' && type !== 'M4')) return;
    const text = type === 'M1' ? `예매 확정 ${d.code} · ${d.eventTitle}` : `환불 완료 ${d.code} · ${d.eventTitle}`;
    try {
      await fetch(this.config.slackWebhookUrl, {
        method: 'POST',
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(3000),
      });
    } catch (e) {
      logger.warn({ err: String(e) }, 'Slack 발송 실패(메일에는 영향 없음)');
    }
  }

  /** make dlq-replay: inbox에서 지운 뒤 다시 처리하고 재처리 표시 */
  async replay(original: Envelope<Record<string, any>>, dryRun: boolean): Promise<string> {
    if (await this.prisma.dlqReplay.findUnique({ where: { eventId: original.id } })) return 'already-replayed';
    if (dryRun) return `would-replay ${original.type}`;
    await this.prisma.processedEvent.deleteMany({ where: { id: original.id } });
    const result = await this.handle(original);
    await this.prisma.dlqReplay.create({ data: { eventId: original.id, result } });
    return result;
  }
}
