import './tracing';
import 'reflect-metadata';
import { createApp } from './bootstrap';
import { ConfigError, loadConfig } from './config';
import { logger } from './common/logger';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) process.exit(1);
    throw e;
  }
  const app = await createApp(config);
  await app.listen(config.port, '0.0.0.0');
  logger.info({ port: config.port }, 'user 시작');
}

main().catch((e) => {
  logger.fatal({ err: String(e) }, '시작 실패');
  process.exit(1);
});
