import { Counter, Histogram } from 'prom-client';
import { registry } from '../common/metrics';

export const consumerEvents = new Counter({
  name: 'kafka_consumer_events_total',
  help: '처리한 이벤트',
  labelNames: ['topic', 'result'],
  registers: [registry],
});
export const consumerSeconds = new Histogram({
  name: 'kafka_consumer_processing_seconds',
  help: '이벤트 처리 시간',
  labelNames: ['topic'],
  registers: [registry],
});
