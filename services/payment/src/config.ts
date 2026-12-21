import { logger } from './common/logger';

export interface Config {
  port: number;
  databaseUrl: string;
  kafkaBrokers: string[];
  userJwksUrl: string;
  mockPgUrl: string;
  publicBaseUrl: string;
  minRemainingMs: number;
  reconcileIntervalMs: number;
  reconcileAfterMs: number;
  confirmTimeoutMs: number;
  outboxPollMs: number;
}

// "30s" | "1m" | "200ms" | "20s"
export function parseDuration(v: string): number {
  const m = /^(\d+)(ms|s|m|h)?$/.exec(v.trim());
  if (!m) throw new Error(`잘못된 기간 형식: ${v}`);
  const n = Number(m[1]);
  return { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[(m[2] ?? 's') as 'ms' | 's' | 'm' | 'h'] * n;
}

export class ConfigError extends Error {
  constructor(readonly missing: string[]) {
    super(`missing env: ${missing.join(', ')}`);
  }
}

// 필수 값이 없으면 이름을 로그로 남기고 즉시 종료(CF2)
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = ['SERVICE_NAME', 'DATABASE_URL', 'KAFKA_BROKERS', 'USER_JWKS_URL'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length > 0) {
    logger.fatal({ missing }, `필수 환경변수 누락: ${missing.join(', ')}`);
    throw new ConfigError(missing);
  }
  return {
    port: Number(env.PORT ?? 8080),
    databaseUrl: env.DATABASE_URL!,
    kafkaBrokers: env.KAFKA_BROKERS!.split(',').map((s) => s.trim()),
    userJwksUrl: env.USER_JWKS_URL!,
    mockPgUrl: env.MOCK_PG_URL ?? 'http://mock-pg.seatline:8080',
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? 'http://localhost').replace(/\/$/, ''),
    minRemainingMs: parseDuration(env.PAYMENT_MIN_REMAINING ?? '30s'),
    reconcileIntervalMs: parseDuration(env.RECONCILE_INTERVAL ?? '60s'),
    reconcileAfterMs: parseDuration(env.RECONCILE_AFTER ?? '30s'),
    confirmTimeoutMs: parseDuration(env.PG_CONFIRM_TIMEOUT ?? '20s'),
    outboxPollMs: parseDuration(env.OUTBOX_POLL_INTERVAL ?? '200ms'),
  };
}

export const CONFIG = Symbol('CONFIG');
