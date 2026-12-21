import { Counter, Histogram } from 'prom-client';
import { registry } from '../common/metrics';

export const attempts = new Counter({
  name: 'payment_attempts_total',
  help: '결제 시도',
  labelNames: ['method'],
  registers: [registry],
});
export const results = new Counter({
  name: 'payment_results_total',
  help: '결제 결과',
  labelNames: ['status', 'reason'],
  registers: [registry],
});
export const confirmSeconds = new Histogram({
  name: 'payment_confirm_seconds',
  help: 'PG 승인 호출 시간',
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20],
  registers: [registry],
});
export const reconciled = new Counter({
  name: 'payment_reconciled_total',
  help: 'reconciler 처리',
  labelNames: ['result'],
  registers: [registry],
});
export const refunds = new Counter({ name: 'payment_refunds_total', help: '환불 수', registers: [registry] });

// 알려진 라벨 조합을 0으로 미리 만든다. 아직 일어나지 않은 결과(이탈·reconciler)도 시계열이 있어
// 대시보드가 "No data" 대신 0을 보여 준다(Prometheus 권장, docs/observability.md O4).
results.labels('done', '').inc(0);
for (const reason of ['CARD_DECLINED', 'LIMIT_EXCEEDED', 'USER_CANCELED', 'CONFIRM_FAILED', 'AMOUNT_MISMATCH'])
  results.labels('failed', reason).inc(0);
results.labels('expired', 'EXPIRED').inc(0);
for (const result of ['done', 'failed']) reconciled.labels(result).inc(0);
