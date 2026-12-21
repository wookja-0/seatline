// make dlq-replay: notification.dlq 를 처음부터 읽어 원본 이벤트를 다시 처리한다(--dry-run 지원).
// 그룹 notification-dlq-replay 로 커밋하므로 같은 DLQ 메시지는 한 번만 재처리한다.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadConfig } from './config';
import { logger } from './common/logger';
import { KafkaService } from './kafka/kafka.service';
import { NotificationService } from './mail/notification.service';

async function main() {
  const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === '1';
  const idleMs = Number(process.env.REPLAY_IDLE_MS ?? 5000);
  const ctx = await NestFactory.createApplicationContext(AppModule.forConfig(loadConfig()), { logger: false });
  const svc = ctx.get(NotificationService);
  const kafka = ctx.get(KafkaService).kafka;
  const consumer = kafka.consumer({
    kafkaJS: {
      groupId: dryRun ? `notification-dlq-dryrun-${Date.now()}` : 'notification-dlq-replay',
      fromBeginning: true,
    },
  });
  await consumer.connect();
  await consumer.subscribe({ topics: ['notification.dlq'] });
  let last = Date.now();
  let n = 0;
  await consumer.run({
    eachMessage: async ({ message }) => {
      last = Date.now();
      const env = JSON.parse(message.value!.toString());
      const r = await svc.replay(env.data.original, dryRun);
      n++;
      logger.info(
        {
          event_id: env.data.original.id,
          type: env.data.original.type,
          error: env.data.error,
          result: r,
          dry_run: dryRun,
        },
        'dlq replay',
      );
    },
  });
  while (Date.now() - last < idleMs) await new Promise((r) => setTimeout(r, 500));
  await consumer.disconnect();
  await ctx.close();
  logger.info({ count: n, dry_run: dryRun }, 'dlq replay 완료');
  process.exit(0);
}

main().catch((e) => {
  logger.fatal({ err: String(e) }, 'dlq replay 실패');
  process.exit(1);
});
