import type { FastifyInstance } from 'fastify';
import { Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { logger } from './logger';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const httpDuration = new Histogram({
  name: 'http_server_requests_seconds',
  help: 'HTTP 서버 요청 처리 시간',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

const QUIET = new Set(['/healthz', '/readyz', '/metrics']);

// 요청마다 메트릭 + 접근 로그(토큰·본문은 남기지 않는다)
export function registerHttpHooks(app: FastifyInstance): void {
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url ?? 'unmatched';
    const seconds = reply.elapsedTime / 1000;
    httpDuration.labels(req.method, route, String(reply.statusCode)).observe(seconds);
    if (!QUIET.has(route)) {
      logger.info(
        { method: req.method, route, status: reply.statusCode, duration_ms: Math.round(reply.elapsedTime) },
        'http request',
      );
    }
  });
}
