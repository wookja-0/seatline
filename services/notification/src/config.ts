import { logger } from './common/logger';

export interface Config {
  port: number;
  databaseUrl: string;
  kafkaBrokers: string[];
  smtpHost: string;
  smtpPort: number;
  smtpFrom: string;
  publicBaseUrl: string;
  userServiceUrl: string;
  retryDelaysMs: number[];
  slackWebhookUrl: string;
}

export class ConfigError extends Error {
  constructor(readonly missing: string[]) {
    super(`missing env: ${missing.join(', ')}`);
  }
}

// docs/notification.md "환경변수". 필수 값이 없으면 이름을 로그로 남기고 종료(CF2)
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = ['SERVICE_NAME', 'DATABASE_URL', 'KAFKA_BROKERS'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length > 0) {
    logger.fatal({ missing }, `필수 환경변수 누락: ${missing.join(', ')}`);
    throw new ConfigError(missing);
  }
  return {
    port: Number(env.PORT ?? 8080),
    databaseUrl: env.DATABASE_URL!,
    kafkaBrokers: env.KAFKA_BROKERS!.split(',').map((s) => s.trim()),
    smtpHost: env.SMTP_HOST ?? 'mailpit.data.svc',
    smtpPort: Number(env.SMTP_PORT ?? 1025),
    smtpFrom: env.SMTP_FROM ?? 'seatline <no-reply@seatline.local>',
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? 'http://localhost').replace(/\/$/, ''),
    userServiceUrl: env.USER_SERVICE_URL ?? 'http://user.seatline:8080',
    retryDelaysMs: (env.MAIL_RETRY_DELAYS_MS ?? '1000,4000,16000').split(',').map(Number),
    slackWebhookUrl: env.SLACK_WEBHOOK_URL ?? '',
  };
}

export const CONFIG = Symbol('CONFIG');
