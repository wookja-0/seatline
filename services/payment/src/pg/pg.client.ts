import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, Config } from '../config';

export class PgError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`mock-pg ${status} ${code}`);
  }
}
export class PgTimeout extends Error {}

export interface SessionReq {
  paymentId: string;
  orderId: string;
  orderName: string;
  amount: number;
  method: string;
  successUrl: string;
  failUrl: string;
  expiresAt: string;
}

// mock-pg 서버 간 API(/v1/*). 승인·취소에는 항상 Idempotency-Key를 붙인다.
@Injectable()
export class PgClient {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    timeoutMs = 5000,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.config.mockPgUrl + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if ((e as Error).name === 'TimeoutError') throw new PgTimeout(path);
      throw new PgError(0, 'NETWORK');
    }
    const text = await res.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // JSON이 아닌 본문(예: Istio fault abort "fault filter abort")도 mock-pg 오류로 다룬다
      throw new PgError(res.status, res.ok ? 'BAD_RESPONSE' : `HTTP_${res.status}`);
    }
    if (!res.ok) throw new PgError(res.status, json?.error?.code ?? `HTTP_${res.status}`);
    return json as T;
  }

  createSession(req: SessionReq) {
    return this.call<{ sessionId: string; checkoutUrl: string }>('POST', '/v1/sessions', req);
  }

  async expireSession(sessionId: string) {
    await this.call('POST', `/v1/sessions/${sessionId}/expire`);
  }

  confirm(paymentId: string, pgToken: string, amount: number) {
    return this.call<{ paymentId: string; status: string; approvedAt: string }>(
      'POST',
      '/v1/payments/confirm',
      { paymentId, pgToken, amount },
      { 'Idempotency-Key': paymentId },
      this.config.confirmTimeoutMs,
    );
  }

  cancel(paymentId: string, amount: number) {
    return this.call<{ status: string; canceledAt: string }>(
      'POST',
      `/v1/payments/${paymentId}/cancel`,
      { reason: 'REFUNDED', amount },
      { 'Idempotency-Key': `refund-${paymentId}` },
    );
  }

  get(paymentId: string) {
    return this.call<{ paymentId: string; status: string; amount: number; approvedAt: string | null }>(
      'GET',
      `/v1/payments/${paymentId}`,
    );
  }
}
