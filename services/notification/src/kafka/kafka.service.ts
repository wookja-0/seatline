import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { KafkaJS } from '@confluentinc/kafka-javascript';
import { CONFIG, Config } from '../config';
import { logger } from '../common/logger';

export interface OutMessage {
  topic: string;
  key: string;
  value: string;
  headers: Record<string, string>;
}

export interface Producer {
  send(messages: OutMessage[]): Promise<void>;
}

// Kafka 클라이언트(@confluentinc/kafka-javascript, KafkaJS 호환 API)
@Injectable()
export class KafkaService implements Producer, OnModuleDestroy {
  readonly kafka: KafkaJS.Kafka;
  private producer?: KafkaJS.Producer;
  private consumers: KafkaJS.Consumer[] = [];

  constructor(@Inject(CONFIG) config: Config) {
    this.kafka = new KafkaJS.Kafka({
      kafkaJS: {
        clientId: process.env.SERVICE_NAME ?? 'notification',
        brokers: config.kafkaBrokers,
        logLevel: KafkaJS.logLevel.WARN,
      },
    });
  }

  async send(messages: OutMessage[]): Promise<void> {
    if (!this.producer) {
      this.producer = this.kafka.producer({ kafkaJS: { acks: -1, idempotent: true } });
      await this.producer.connect();
    }
    const byTopic = new Map<string, OutMessage[]>();
    for (const m of messages) byTopic.set(m.topic, [...(byTopic.get(m.topic) ?? []), m]);
    await this.producer.sendBatch({
      topicMessages: [...byTopic].map(([topic, ms]) => ({
        topic,
        messages: ms.map((m) => ({ key: m.key, value: m.value, headers: m.headers })),
      })),
    });
  }

  async consume(
    groupId: string,
    topics: string[],
    handle: (topic: string, value: Buffer | null, headers: Record<string, unknown>) => Promise<void>,
  ) {
    const consumer = this.kafka.consumer({ kafkaJS: { groupId, fromBeginning: true } });
    await consumer.connect();
    await consumer.subscribe({ topics });
    await consumer.run({
      eachMessage: async ({ topic, message }) =>
        handle(topic, message.value, (message.headers ?? {}) as Record<string, unknown>),
    });
    this.consumers.push(consumer);
    logger.info({ groupId, topics }, 'kafka consumer started');
  }

  async ping(): Promise<boolean> {
    try {
      const admin = this.kafka.admin();
      await admin.connect();
      await admin.listTopics();
      await admin.disconnect();
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy() {
    await Promise.allSettled([...this.consumers.map((c) => c.disconnect()), this.producer?.disconnect()]);
  }
}
