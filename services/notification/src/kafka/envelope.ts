import { context, propagation } from '@opentelemetry/api';
import { nowKst } from '../common/time';
import { uuidv7 } from '../common/uuid';

export const SOURCE = 'notification';

// 이벤트 공통 형식(envelope) { id, type, source, time, version, data } (docs/events.md)
export interface Envelope<T = unknown> {
  id: string;
  type: string;
  source: string;
  time: string;
  version: number;
  data: T;
}

export function envelope<T>(type: string, data: T): Envelope<T> {
  return { id: uuidv7(), type, source: SOURCE, time: nowKst(), version: 1, data };
}

export function currentTraceparent(): string {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ?? '';
}

export function contextFromHeaders(headers: Record<string, unknown> | undefined) {
  const carrier: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (v != null) carrier[k] = Buffer.isBuffer(v) ? v.toString() : String(v);
  }
  return propagation.extract(context.active(), carrier);
}
