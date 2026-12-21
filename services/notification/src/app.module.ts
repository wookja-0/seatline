import { DynamicModule, Module } from '@nestjs/common';
import { CONFIG, Config } from './config';
import { HealthController } from './health/health.controller';
import { KafkaService } from './kafka/kafka.service';
import { MailConsumer } from './mail/consumer';
import { SmtpMailer } from './mail/mailer';
import { NotificationService } from './mail/notification.service';
import { UserClient } from './mail/user-client';
import { PrismaService } from './prisma.service';

@Module({})
export class AppModule {
  static forConfig(config: Config): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [
        { provide: CONFIG, useValue: config },
        PrismaService,
        KafkaService,
        SmtpMailer,
        UserClient,
        NotificationService,
        MailConsumer,
      ],
    };
  }
}
