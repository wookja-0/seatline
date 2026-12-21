import './tracing';
import 'reflect-metadata';
import { createApp } from './bootstrap';
import { ConfigError, loadConfig, type Config } from './config';
import { logger } from './common/logger';
import { KafkaService } from './kafka/kafka.service';
import { GROUP, MailConsumer, TOPICS } from './mail/consumer';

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
  const consumer = app.get(MailConsumer);
  await app.get(KafkaService).consume(GROUP, TOPICS, (t, v, h) => consumer.handle(t, v, h));
  logger.info({ port: config.port, slack: !!config.slackWebhookUrl }, 'notification 시작');
}

main().catch((e) => {
  logger.fatal({ err: String(e) }, '시작 실패');
  process.exit(1);
});
