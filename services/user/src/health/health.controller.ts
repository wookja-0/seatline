import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client } from 'pg';
import { registry } from '../common/metrics';
import { CONFIG, Config } from '../config';

@Controller()
export class HealthController {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  @Get('/healthz')
  healthz() {
    return { status: 'ok' };
  }

  // DB 연결 확인. 실패하면 503. 앱 커넥션 풀과 따로 짧은 연결로 확인하고(풀이 꽉 차도 영향 없음),
  // 마지막 성공을 30초 동안 인정한다: 로그인 폭주 때 argon2가 libuv 스레드 풀을 차지해 연결(DNS 조회)이 밀려도
  // 바로 응답해 파드가 엔드포인트에서 빠지지 않게 한다. 확인은 5초마다 뒤에서 한 번씩만 돈다.
  private lastOk = 0;
  private checking: Promise<boolean> | null = null;

  private checkDb(): Promise<boolean> {
    if (this.checking) return this.checking;
    const c = new Client({
      connectionString: this.config.databaseUrl,
      connectionTimeoutMillis: 2000,
      query_timeout: 2000,
    });
    this.checking = c
      .connect()
      .then(() => c.query('SELECT 1'))
      .then(() => {
        this.lastOk = Date.now();
        return true;
      })
      .catch(() => false)
      .finally(() => {
        void c.end().catch(() => undefined);
        this.checking = null;
      });
    return this.checking;
  }

  @Get('/readyz')
  async readyz(@Res() reply: FastifyReply) {
    const age = Date.now() - this.lastOk;
    let db: boolean;
    if (age < 30_000) {
      db = true;
      if (age > 5_000) void this.checkDb(); // 뒤에서 새로 확인
    } else {
      db = await this.checkDb();
    }
    reply.status(db ? 200 : 503).send({ status: db ? 'ok' : 'unavailable', checks: { db } });
  }

  @Get('/metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  metrics() {
    return registry.metrics();
  }
}
