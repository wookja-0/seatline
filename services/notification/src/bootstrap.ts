import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { Config } from './config';
import { ErrorFilter } from './common/errors';
import { NestPinoLogger } from './common/logger';
import { registerHttpHooks } from './common/metrics';

export async function createApp(config: Config): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forConfig(config), new FastifyAdapter(), {
    logger: new NestPinoLogger(),
  });
  registerHttpHooks(app.getHttpAdapter().getInstance());
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  return app;
}
