// seed Job: admin·demo 계정 upsert (docs/data-model.md "계정"). 비밀번호는 Secret seed-accounts.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { CONFIG } from './config';
import { PrismaService } from './prisma.service';
import { logger } from './common/logger';
import { UsersService } from './users/users.service';

async function seed() {
  const admin = process.env.ADMIN_PASSWORD;
  const demo = process.env.DEMO_PASSWORD;
  if (!process.env.DATABASE_URL || !admin || !demo) {
    logger.fatal('DATABASE_URL, ADMIN_PASSWORD, DEMO_PASSWORD 가 필요함');
    process.exit(1);
  }
  const config = { port: 0, databaseUrl: process.env.DATABASE_URL, jwtPrivateKeyPath: '', jwtTtlSeconds: 0 };
  @Module({ providers: [{ provide: CONFIG, useValue: config }, PrismaService, UsersService] })
  class SeedModule {}
  const ctx = await NestFactory.createApplicationContext(SeedModule, { logger: false });
  const users = ctx.get(UsersService);
  await users.upsert('admin@seatline.local', admin, '관리자', 'admin');
  await users.upsert('demo@seatline.local', demo, '김지우', 'user');
  logger.info('seed: admin@seatline.local, demo@seatline.local');
  await ctx.close();
}

seed().catch((e) => {
  logger.fatal({ err: String(e) }, 'seed 실패');
  process.exit(1);
});
