import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Gauge, Histogram } from 'prom-client';
import { Prisma } from '../generated/prisma/client';
import { CONFIG, Config } from '../config';
import { logger } from '../common/logger';
import { registry } from '../common/metrics';
import { PrismaService } from '../prisma.service';
import { currentTraceparent, envelope } from './envelope';
import { KafkaService, Producer } from './kafka.service';

type Tx = Prisma.TransactionClient;

/** 트랜잭션 안에서 이벤트를 outbox에 넣는다(reservation과 같은 방식, docs/data-model.md) */
export async function addOutbox<T>(tx: Tx, topic: string, key: string, data: T) {
  const env = envelope(topic, data);
  await tx.outbox.create({
    data: { id: env.id, topic, key, payload: env as never, traceparent: currentTraceparent() },
  });
  return env;
}

const pending = new Gauge({ name: 'outbox_pending', help: '발행 대기 outbox 수', registers: [registry] });
const lag = new Histogram({
  name: 'outbox_publish_lag_seconds',
  help: 'outbox 기록부터 발행까지',
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [registry],
});

interface Row {
  id: string;
  topic: string;
  key: string;
  payload: unknown;
  traceparent: string;
  created_at: Date;
}

@Injectable()
export class OutboxRelay implements OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(KafkaService) private readonly producer: Producer,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  start() {
    this.timer = setInterval(() => void this.tick(), this.config.outboxPollMs);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      while ((await this.once()) === 100);
      pending.set(await this.prisma.outbox.count({ where: { publishedAt: null } }));
    } catch (e) {
      logger.warn({ err: String(e) }, 'outbox relay');
    } finally {
      this.running = false;
    }
  }

  /** 미발행을 created_at 순으로 최대 100건 잠그고 발행 후 표시. 발행 성공 뒤 표시하므로 중복 발행이 있을 수 있다 */
  async once(): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`
        SELECT id::text, topic, key, payload, traceparent, created_at FROM outbox
        WHERE published_at IS NULL ORDER BY created_at, id LIMIT 100 FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return 0;
      await this.producer.send(
        rows.map((r) => ({
          topic: r.topic,
          key: r.key,
          value: JSON.stringify(r.payload),
          headers: { 'content-type': 'application/json', ...(r.traceparent ? { traceparent: r.traceparent } : {}) },
        })),
      );
      await tx.$executeRaw`UPDATE outbox SET published_at = now() WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`;
      const now = Date.now();
      for (const r of rows) lag.observe((now - r.created_at.getTime()) / 1000);
      return rows.length;
    });
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
