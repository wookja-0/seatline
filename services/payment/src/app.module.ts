import { DynamicModule, Module } from '@nestjs/common';
import { AuthGuard, VERIFIER } from './auth/auth.guard';
import { JwksVerifier } from './auth/jwks';
import { CONFIG, Config } from './config';
import { HealthController } from './health/health.controller';
import { KafkaService } from './kafka/kafka.service';
import { OutboxRelay } from './kafka/outbox';
import { PaymentConsumer } from './payments/consumer';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import { PgClient } from './pg/pg.client';
import { PrismaService } from './prisma.service';

@Module({})
export class AppModule {
  static forConfig(config: Config, verifier?: JwksVerifier): DynamicModule {
    return {
      module: AppModule,
      controllers: [PaymentsController, HealthController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: VERIFIER, useValue: verifier ?? new JwksVerifier(config.userJwksUrl) },
        PrismaService,
        KafkaService,
        OutboxRelay,
        PgClient,
        PaymentsService,
        PaymentConsumer,
        AuthGuard,
      ],
    };
  }
}
