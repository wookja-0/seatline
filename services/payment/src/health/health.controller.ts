import { Controller, Get, Header, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { registry } from '../common/metrics';
import { KafkaService } from '../kafka/kafka.service';
import { PrismaService } from '../prisma.service';

@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kafka: KafkaService,
  ) {}

  @Get('/healthz')
  healthz() {
    return { status: 'ok' };
  }

  // DB·Kafka 연결 확인. 실패하면 503
  @Get('/readyz')
  async readyz(@Res() reply: FastifyReply) {
    const timeout = <T>(p: Promise<T>, v: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(v), 2000))]);
    const [db, kafka] = await Promise.all([
      timeout(
        this.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
        false,
      ),
      timeout(this.kafka.ping(), false),
    ]);
    const ok = db && kafka;
    reply.status(ok ? 200 : 503).send({ status: ok ? 'ok' : 'unavailable', checks: { db, kafka } });
  }

  @Get('/metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  metrics() {
    return registry.metrics();
  }
}
