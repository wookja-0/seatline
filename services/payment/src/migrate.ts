// 마이그레이션 Job: prisma/migrations/*/migration.sql 을 순서대로 적용한다.
// Prisma CLI(수백 MB)를 런타임 이미지에 넣지 않으려고 같은 기록 테이블(_prisma_migrations)과 checksum 형식을 쓴다.
// 그래서 개발 중에는 `prisma migrate dev/deploy`와 섞어 써도 된다.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { logger } from './common/logger';

const DDL = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
)`;

export async function migrateUp(databaseUrl: string, dir = join(__dirname, '../prisma/migrations')): Promise<string[]> {
  const c = new Client({ connectionString: databaseUrl });
  await c.connect();
  const applied: string[] = [];
  try {
    await c.query('SELECT pg_advisory_lock(72707)');
    await c.query(DDL);
    const done = new Set(
      (
        await c.query(
          `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
        )
      ).rows.map((r) => r.migration_name),
    );
    for (const name of readdirSync(dir)
      .filter((d) => /^\d+_/.test(d))
      .sort()) {
      if (done.has(name)) continue;
      const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      await c.query('BEGIN');
      try {
        await c.query(sql);
        await c.query(
          `INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count) VALUES ($1, $2, now(), $3, 1)`,
          [randomUUID(), checksum, name],
        );
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      }
      applied.push(name);
      logger.info({ migration: name }, 'migration applied');
    }
  } finally {
    await c.query('SELECT pg_advisory_unlock(72707)').catch(() => undefined);
    await c.end();
  }
  return applied;
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    logger.fatal({ missing: ['DATABASE_URL'] }, '필수 환경변수 누락: DATABASE_URL');
    process.exit(1);
  }
  migrateUp(url)
    .then((a) => logger.info({ applied: a.length }, 'migrate up 완료'))
    .catch((e) => {
      logger.fatal({ err: String(e) }, 'migrate 실패');
      process.exit(1);
    });
}
