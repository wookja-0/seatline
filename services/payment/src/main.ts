import './tracing';
import 'reflect-metadata';
import { createApp } from './bootstrap';
import { ConfigError, loadConfig, type Config } from './config';
import { logger } from './common/logger';
import { KafkaService } from './kafka/kafka.service';
import { OutboxRelay } from './kafka/outbox';
import { GROUP, PaymentConsumer, TOPICS } from './payments/consumer';
import { PaymentsService } from './payments/payments.service';

async function main() {
  let config: Config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) process.exit(1);
    throw e;
  }
  const app = await createApp(config);
  await app.listen(config.port, '0.0.0.0');
  app.get(OutboxRelay).start();
  const consumer = app.get(PaymentConsumer);
  await app.get(KafkaService).consume(GROUP, TOPICS, (t, v, h) => consumer.handle(t, v, h));
  const payments = app.get(PaymentsService);
  setInterval(
    () => void payments.reconcile().catch((e) => logger.warn({ err: String(e) }, 'reconcile')),
    config.reconcileIntervalMs,
  );
  logger.info({ port: config.port }, 'payment 시작');
}

main().catch((e) => {
  logger.fatal({ err: String(e) }, '시작 실패');
  process.exit(1);
});
