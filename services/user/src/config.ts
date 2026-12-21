import { logger } from './common/logger';

export interface Config {
  port: number;
  databaseUrl: string;
  jwtPrivateKeyPath: string;
  jwtTtlSeconds: number;
}

// "1h" | "30m" | "45s" | "3600"
export function parseDuration(v: string): number {
  const m = /^(\d+)([hms]?)$/.exec(v.trim());
  if (!m) throw new Error(`잘못된 기간 형식: ${v}`);
  const n = Number(m[1]);
  return m[2] === 'h' ? n * 3600 : m[2] === 'm' ? n * 60 : n;
}

// 필수 값이 없으면 이름을 로그로 남기고 즉시 종료(CF2)
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = ['DATABASE_URL', 'JWT_PRIVATE_KEY_PATH', 'SERVICE_NAME'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length > 0) {
    logger.fatal({ missing }, `필수 환경변수 누락: ${missing.join(', ')}`);
    throw new ConfigError(missing);
  }
  return {
    port: Number(env.PORT ?? 8080),
    databaseUrl: env.DATABASE_URL!,
    jwtPrivateKeyPath: env.JWT_PRIVATE_KEY_PATH!,
    jwtTtlSeconds: parseDuration(env.JWT_TTL ?? '1h'),
  };
}

export class ConfigError extends Error {
  constructor(readonly missing: string[]) {
    super(`missing env: ${missing.join(', ')}`);
  }
}

export const CONFIG = Symbol('CONFIG');
