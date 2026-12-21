import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { CONFIG, Config } from './config';

const POOL_MAX = 20;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(CONFIG) config: Config) {
    // 오픈 러시 때 로그인이 몰려도 커넥션 대기로 500이 나지 않게: 풀 20, 획득 대기 10초.
    // 놀던 연결을 닫지 않는다(idleTimeoutMillis 0): 부하가 시작될 때 새 연결을 만들면 DNS 조회·SCRAM 인증이
    // argon2가 차지한 libuv 스레드 풀 뒤에 줄을 서 10초를 넘긴다
    super({
      adapter: new PrismaPg({
        connectionString: config.databaseUrl,
        max: POOL_MAX,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 0,
      }),
    });
  }

  // 기동 때 풀을 최대치까지 미리 연다(실패해도 기동은 계속, 필요할 때 다시 연결)
  async onModuleInit(): Promise<void> {
    await Promise.allSettled(Array.from({ length: POOL_MAX }, () => this.$queryRaw`SELECT pg_sleep(0.05)`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
