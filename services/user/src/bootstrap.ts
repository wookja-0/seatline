import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { Config } from './config';
import { AppError, ErrorFilter } from './common/errors';
import { NestPinoLogger } from './common/logger';
import { registerHttpHooks } from './common/metrics';

function fieldErrors(errors: ValidationError[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of errors) {
    const msgs = Object.values(e.constraints ?? {});
    out[e.property] = msgs[msgs.length - 1] ?? '값을 확인해 주세요.';
  }
  return out;
}

// main.ts 와 테스트가 같은 앱 구성을 쓴다
export async function createApp(config: Config): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forConfig(config), new FastifyAdapter(), {
    logger: new NestPinoLogger(),
  });
  registerHttpHooks(app.getHttpAdapter().getInstance());
  app.useGlobalFilters(new ErrorFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: (errors) =>
        errors.length
          ? new AppError(400, 'VALIDATION_FAILED', '입력값을 확인해 주세요.', { fields: fieldErrors(errors) })
          : new BadRequestException(),
    }),
  );
  app.enableShutdownHooks();
  return app;
}
