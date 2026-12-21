import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { JwksVerifier } from './auth/jwks';
import { AppModule } from './app.module';
import { Config } from './config';
import { AppError, ErrorFilter } from './common/errors';
import { NestPinoLogger } from './common/logger';
import { registerHttpHooks } from './common/metrics';

function fieldErrors(errors: ValidationError[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of errors) out[e.property] = Object.values(e.constraints ?? {}).pop() ?? '값을 확인해 주세요.';
  return out;
}

export async function createApp(config: Config, verifier?: JwksVerifier): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forConfig(config, verifier),
    new FastifyAdapter(),
    {
      logger: new NestPinoLogger(),
    },
  );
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
