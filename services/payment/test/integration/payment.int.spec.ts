// 통합: 실제 Postgres(testcontainers) + 가짜 mock-pg HTTP 서버 + 앱 전체(Fastify inject)
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import { JwksVerifier } from '../../src/auth/jwks';
import { createApp } from '../../src/bootstrap';
import type { Config } from '../../src/config';
import { toKst } from '../../src/common/time';
import { uuidv7 } from '../../src/common/uuid';
import { PaymentConsumer } from '../../src/payments/consumer';
import { PaymentsService } from '../../src/payments/payments.service';
import { migrateUp } from '../../src/migrate';
import { examples, validateEvent } from '../contract';

let pg: StartedPostgreSqlContainer;
let app: NestFastifyApplication;
let db: Client;
let pgServer: Server;
let svc: PaymentsService;
let consumer: PaymentConsumer;

// ---- 가짜 mock-pg ----
const fake = {
  calls: [] as { method: string; path: string; key?: string; body?: any }[],
  confirm: 'ok' as 'ok' | '503' | '503text' | 'slow',
  getStatus: 'DONE',
};
function startFakePg(): Promise<string> {
  pgServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : undefined;
      fake.calls.push({ method: req.method!, path: req.url!, key: req.headers['idempotency-key'] as string, body });
      const json = (status: number, b: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      if (req.url === '/v1/sessions')
        return json(201, { sessionId: `s-${body.paymentId}`, checkoutUrl: `/pg/checkout/s-${body.paymentId}` });
      if (req.url!.endsWith('/expire')) return res.writeHead(204).end();
      if (req.url === '/v1/payments/confirm') {
        if (fake.confirm === '503') return json(503, { error: { code: 'PG_UNAVAILABLE' } });
        if (fake.confirm === '503text')
          return res.writeHead(503, { 'Content-Type': 'text/plain' }).end('fault filter abort'); // Istio fault abort
        if (fake.confirm === 'slow')
          return setTimeout(
            () => json(200, { paymentId: body.paymentId, status: 'DONE', approvedAt: toKst(new Date()) }),
            1500,
          );
        return json(200, { paymentId: body.paymentId, status: 'DONE', approvedAt: toKst(new Date()) });
      }
      if (req.url!.endsWith('/cancel')) return json(200, { status: 'CANCELED', canceledAt: toKst(new Date()) });
      if (req.method === 'GET')
        return json(200, {
          paymentId: req.url!.split('/').pop(),
          status: fake.getStatus,
          amount: 1,
          approvedAt: toKst(new Date()),
        });
      json(404, {});
    });
  });
  return new Promise((r) =>
    pgServer.listen(0, () => r(`http://127.0.0.1:${(pgServer.address() as AddressInfo).port}`)),
  );
}

// ---- 토큰 ----
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
function token(sub: string) {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const input = `${b({ alg: 'RS256', kid: 'k1' })}.${b({ iss: 'seatline-user', aud: 'seatline', sub, role: 'user', iat: now, exp: now + 3600 })}`;
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`;
}

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:17').start();
  await migrateUp(pg.getConnectionUri());
  db = new Client({ connectionString: pg.getConnectionUri() });
  await db.connect();
  const pgUrl = await startFakePg();
  const config: Config = {
    port: 0,
    databaseUrl: pg.getConnectionUri(),
    kafkaBrokers: ['127.0.0.1:1'],
    userJwksUrl: 'unused',
    mockPgUrl: pgUrl,
    publicBaseUrl: 'http://localhost',
    minRemainingMs: 30_000,
    reconcileIntervalMs: 60_000,
    reconcileAfterMs: 0,
    confirmTimeoutMs: 500,
    outboxPollMs: 200,
  };
  app = await createApp(config, new JwksVerifier('x', async () => ({ keys: [jwk] })));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  svc = app.get(PaymentsService);
  consumer = app.get(PaymentConsumer);
});

afterAll(async () => {
  await app?.close();
  await db?.end();
  pgServer?.close();
  await pg?.stop();
});

const req = (method: 'GET' | 'POST', url: string, user: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { authorization: `Bearer ${token(user)}` } });

const seats = [
  { seatId: uuidv7(), zone: 'B', row: 'D', no: 8, grade: 'R', price: 99000 },
  { seatId: uuidv7(), zone: 'B', row: 'D', no: 9, grade: 'R', price: 99000 },
];
function heldEnv(user: string, holdMs = 5 * 60_000, rid = uuidv7()) {
  return {
    id: uuidv7(),
    type: 'reservation.held',
    source: 'reservation',
    time: toKst(new Date()),
    version: 1,
    data: {
      reservationId: rid,
      code: `R-${rid.slice(-8).toUpperCase()}`,
      userId: user,
      eventTitle: '겨울 재즈 나이트',
      seats,
      amount: 198000,
      holdExpiresAt: toKst(new Date(Date.now() + holdMs)),
    },
  };
}
const send = (env: any) => consumer.handle(env.type, Buffer.from(JSON.stringify(env)), {});
const outbox = async (key: string) =>
  (await db.query(`SELECT topic, payload FROM outbox WHERE key = $1 ORDER BY created_at, id`, [key])).rows;

async function readyPayment(user = uuidv7()) {
  const h = heldEnv(user);
  await send(h);
  const r = await req('POST', '/api/payments', user, { reservationId: h.data.reservationId, method: 'card' });
  expect(r.statusCode).toBe(201);
  return { user, rid: h.data.reservationId, pid: r.json().paymentId as string, held: h };
}

describe('payment', () => {
  it('[PY1] 프로젝션: held로 생성, cancelled로 갱신, 순서 바뀐 도착(취소 먼저)', async () => {
    const user = uuidv7();
    const h = heldEnv(user);
    await send(h);
    let p = (await db.query(`SELECT * FROM reservation_projection WHERE reservation_id = $1`, [h.data.reservationId]))
      .rows[0];
    expect(p).toMatchObject({
      status: 'HELD',
      amount: 198000,
      order_name: '겨울 재즈 나이트 · R석 2매',
      code: h.data.code,
    });
    await send({
      ...h,
      id: uuidv7(),
      type: 'reservation.cancelled',
      data: { ...h.data, reason: 'EXPIRED', cancelledAt: toKst(new Date()) },
    });
    p = (await db.query(`SELECT * FROM reservation_projection WHERE reservation_id = $1`, [h.data.reservationId]))
      .rows[0];
    expect(p.status).toBe('CANCELLED');
    // 취소가 held보다 먼저 온 경우: held는 무시
    const h2 = heldEnv(user);
    await send({
      ...h2,
      id: uuidv7(),
      type: 'reservation.cancelled',
      data: { ...h2.data, reason: 'EXPIRED', cancelledAt: toKst(new Date()) },
    });
    await send(h2);
    p = (await db.query(`SELECT * FROM reservation_projection WHERE reservation_id = $1`, [h2.data.reservationId]))
      .rows[0];
    expect(p.status).toBe('CANCELLED');
    // 같은 이벤트 두 번 → 한 번만
    expect(await svc.onHeld(h.id, h.data as any)).toBe(false);
  });

  it('[PY2] 결제 시작: READY, mock-pg 세션, payment.ready, checkoutUrl', async () => {
    const { pid, rid } = await readyPayment();
    const row = (await db.query(`SELECT * FROM payments WHERE id = $1`, [pid])).rows[0];
    expect(row).toMatchObject({ status: 'READY', amount: 198000, pg_session_id: `s-${pid}` });
    const session = fake.calls.find((c) => c.path === '/v1/sessions' && c.body.paymentId === pid)!;
    expect(session.body).toMatchObject({
      orderName: '겨울 재즈 나이트 · R석 2매',
      amount: 198000,
      successUrl: 'http://localhost/payments/success',
      failUrl: 'http://localhost/payments/fail',
    });
    expect((await outbox(rid)).map((o) => o.topic)).toEqual(['payment.ready']);
  });

  it('[PY3] 프로젝션 없음: 409 RESERVATION_NOT_READY + Retry-After', async () => {
    const r = await req('POST', '/api/payments', uuidv7(), { reservationId: uuidv7(), method: 'card' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('RESERVATION_NOT_READY');
    expect(r.headers['retry-after']).toBe('1');
  });

  it('[PY4] 남은 선점 30초 미만: 409 HOLD_TOO_SHORT', async () => {
    const user = uuidv7();
    const h = heldEnv(user, 20_000);
    await send(h);
    const r = await req('POST', '/api/payments', user, { reservationId: h.data.reservationId, method: 'card' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('HOLD_TOO_SHORT');
  });

  it('[PY5] 진행 중 시도 있으면 409 PAYMENT_IN_PROGRESS + 기존 URL, DB 유니크로도 막힘 [R7]', async () => {
    const { user, rid, pid } = await readyPayment();
    const r = await req('POST', '/api/payments', user, { reservationId: rid, method: 'easy' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({
      code: 'PAYMENT_IN_PROGRESS',
      details: { checkoutUrl: `/pg/checkout/s-${pid}` },
    });
    await expect(
      db.query(
        `INSERT INTO payments (id, reservation_id, user_id, method, amount, status) VALUES ($1, $2, $3, 'card', 1, 'READY')`,
        [uuidv7(), rid, user],
      ),
    ).rejects.toThrow(/payments_in_progress_uq/);
    // 동시에 여러 번 눌러도 READY는 1건
    const user2 = uuidv7();
    const h = heldEnv(user2);
    await send(h);
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        req('POST', '/api/payments', user2, { reservationId: h.data.reservationId, method: 'card' }),
      ),
    );
    expect(rs.filter((x) => x.statusCode === 201)).toHaveLength(1);
    const n = (
      await db.query(`SELECT count(*)::int AS n FROM payments WHERE reservation_id = $1`, [h.data.reservationId])
    ).rows[0].n;
    expect(n).toBe(1);
  });

  it('[PY6] confirm 성공: DONE, payment.completed / [R3] 다시 불러도 같은 결과, 승인 호출은 같은 키', async () => {
    const { user, pid, rid } = await readyPayment();
    fake.confirm = 'ok';
    const r = await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 198000 });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ paymentId: pid, status: 'DONE', reservationId: rid });
    const again = await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 198000 });
    expect(again.json()).toEqual(r.json());
    const confirms = fake.calls.filter((c) => c.path === '/v1/payments/confirm' && c.body.paymentId === pid);
    expect(confirms).toHaveLength(1);
    expect(confirms[0].key).toBe(pid);
    expect((await outbox(rid)).map((o) => o.topic)).toEqual(['payment.ready', 'payment.completed']);
  });

  it('[PY7] confirm 실패(mock-pg 503): FAILED(CONFIRM_FAILED), payment.failed, 402', async () => {
    const { user, pid, rid } = await readyPayment();
    fake.confirm = '503';
    const r = await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 198000 });
    fake.confirm = 'ok';
    expect(r.statusCode).toBe(402);
    expect(r.json().error.code).toBe('CONFIRM_FAILED');
    const row = (await db.query(`SELECT status, failure_code FROM payments WHERE id = $1`, [pid])).rows[0];
    expect(row).toEqual({ status: 'FAILED', failure_code: 'CONFIRM_FAILED' });
    const ev = (await outbox(rid)).pop()!;
    expect(ev.topic).toBe('payment.failed');
    expect(ev.payload.data).toMatchObject({ reason: 'CONFIRM_FAILED', countsAsFailure: true });
  });

  it('[PY7] confirm 실패(JSON이 아닌 503, Istio fault abort)도 CONFIRM_FAILED 402', async () => {
    const { user, pid } = await readyPayment();
    fake.confirm = '503text';
    const r = await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 198000 });
    fake.confirm = 'ok';
    expect(r.statusCode).toBe(402);
    expect(r.json().error.code).toBe('CONFIRM_FAILED');
    const row = (await db.query(`SELECT status, failure_code FROM payments WHERE id = $1`, [pid])).rows[0];
    expect(row).toEqual({ status: 'FAILED', failure_code: 'CONFIRM_FAILED' });
  });

  it('[PY8] fail 기록: SESSION_EXPIRED → EXPIRED, USER_CANCELED는 countsAsFailure=false', async () => {
    const a = await readyPayment();
    let r = await req('POST', `/api/payments/${a.pid}/fail`, a.user, { code: 'USER_CANCELED' });
    expect(r.json()).toMatchObject({ status: 'FAILED' });
    expect((await outbox(a.rid)).pop()!.payload.data).toMatchObject({
      reason: 'USER_CANCELED',
      countsAsFailure: false,
    });
    const b = await readyPayment();
    r = await req('POST', `/api/payments/${b.pid}/fail`, b.user, { code: 'SESSION_EXPIRED' });
    expect(r.json()).toMatchObject({ status: 'EXPIRED' });
    expect((await outbox(b.rid)).pop()!.payload.data).toMatchObject({ reason: 'EXPIRED', countsAsFailure: true });
    const c = await readyPayment();
    await req('POST', `/api/payments/${c.pid}/fail`, c.user, { code: 'CARD_DECLINED' });
    expect((await outbox(c.rid)).pop()!.payload.data).toMatchObject({ reason: 'CARD_DECLINED', countsAsFailure: true });
    // 실패 후 같은 예약으로 다시 결제 가능
    const again = await req('POST', '/api/payments', c.user, { reservationId: c.rid, method: 'card' });
    expect(again.statusCode).toBe(201);
    expect((await req('POST', `/api/payments/${c.pid}/fail`, c.user, { code: 'NOPE' })).statusCode).toBe(400);
  });

  it('[PY9] [R5] 결제창을 닫고 안 돌아옴: 예약 만료(취소) 시 READY → EXPIRED, mock-pg 세션 expire 호출', async () => {
    const { pid, rid, held } = await readyPayment();
    await send({
      ...held,
      id: uuidv7(),
      type: 'reservation.cancelled',
      data: { ...held.data, reason: 'EXPIRED', cancelledAt: toKst(new Date()) },
    });
    expect((await db.query(`SELECT status FROM payments WHERE id = $1`, [pid])).rows[0].status).toBe('EXPIRED');
    expect(fake.calls.some((c) => c.path === `/v1/sessions/s-${pid}/expire`)).toBe(true);
    expect((await outbox(rid)).pop()!.payload.data).toMatchObject({ reason: 'EXPIRED' });
  });

  it('[R2] 선점 만료 후 늦은 승인: 409 HOLD_EXPIRED, 승인 호출 없음', async () => {
    const { user, pid, held } = await readyPayment();
    await db.query(
      `UPDATE reservation_projection SET hold_expires_at = now() - interval '1 second' WHERE reservation_id = $1`,
      [held.data.reservationId],
    );
    const r = await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 198000 });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('HOLD_EXPIRED');
    expect(fake.calls.some((c) => c.path === '/v1/payments/confirm' && c.body.paymentId === pid)).toBe(false);
  });

  it('[R4] URL 금액 변조: 422 AMOUNT_MISMATCH, 승인하지 않음', async () => {
    const { user, pid } = await readyPayment();
    const r = await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 1000 });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe('AMOUNT_MISMATCH');
    expect(fake.calls.some((c) => c.path === '/v1/payments/confirm' && c.body.paymentId === pid)).toBe(false);
  });

  it('[R8] 다른 사용자의 paymentId로 confirm: 403 / [SEC2] 조회도 403', async () => {
    const { pid } = await readyPayment();
    const other = uuidv7();
    expect(
      (await req('POST', '/api/payments/confirm', other, { paymentId: pid, pgToken: 't', amount: 198000 })).statusCode,
    ).toBe(403);
    expect((await req('GET', `/api/payments/${pid}`, other)).statusCode).toBe(403);
    expect((await req('POST', `/api/payments/${pid}/fail`, other, { code: 'USER_CANCELED' })).statusCode).toBe(403);
    expect((await req('GET', `/api/payments?reservationId=${uuidv7()}`, other)).json().items).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `/api/payments/${pid}` })).statusCode).toBe(401);
  });

  it('[PY10] 환불: mock-pg 취소(Idempotency-Key refund-{id}), REFUNDED, payment.refunded', async () => {
    const { user, pid, rid } = await readyPayment();
    await req('POST', '/api/payments/confirm', user, { paymentId: pid, pgToken: 't', amount: 198000 });
    const ev = {
      id: uuidv7(),
      type: 'payment.refund-requested',
      source: 'reservation',
      time: toKst(new Date()),
      version: 1,
      data: { reservationId: rid, paymentId: pid, amount: 198000, reason: 'REFUNDED' },
    };
    await send(ev);
    await send(ev); // 중복 전달
    const row = (await db.query(`SELECT status, refunded_at FROM payments WHERE id = $1`, [pid])).rows[0];
    expect(row.status).toBe('REFUNDED');
    const cancels = fake.calls.filter((c) => c.path === `/v1/payments/${pid}/cancel`);
    expect(cancels.length).toBe(1);
    expect(cancels[0].key).toBe(`refund-${pid}`);
    expect((await outbox(rid)).filter((o) => o.topic === 'payment.refunded')).toHaveLength(1);
  });

  it('[PY11] reconciler: 오래된 CONFIRMING을 mock-pg 조회로 마무리 (승인 시간 초과 → CONFIRMING 유지) [R6]', async () => {
    const a = await readyPayment();
    fake.confirm = 'slow';
    const r = await req('POST', '/api/payments/confirm', a.user, { paymentId: a.pid, pgToken: 't', amount: 198000 });
    fake.confirm = 'ok';
    expect(r.json()).toMatchObject({ status: 'CONFIRMING' });
    // payment가 결과를 저장하기 전에 죽은 상황과 같다(R6): mock-pg는 DONE
    fake.getStatus = 'DONE';
    await svc.reconcile();
    expect((await db.query(`SELECT status FROM payments WHERE id = $1`, [a.pid])).rows[0].status).toBe('DONE');
    expect((await outbox(a.rid)).pop()!.topic).toBe('payment.completed');
    // mock-pg에서 승인 안 된 건 → FAILED
    const b = await readyPayment();
    await db.query(
      `UPDATE payments SET status = 'CONFIRMING', authorized_at = now() - interval '1 minute' WHERE id = $1`,
      [b.pid],
    );
    fake.getStatus = 'AUTHORIZED';
    await svc.reconcile();
    expect((await db.query(`SELECT status, failure_code FROM payments WHERE id = $1`, [b.pid])).rows[0]).toEqual({
      status: 'FAILED',
      failure_code: 'CONFIRM_FAILED',
    });
  });
});

describe('계약', () => {
  it('[K2] 예시 이벤트(held, cancelled, refund-requested)를 컨슈머가 처리', async () => {
    const ex = examples();
    for (const t of ['reservation.held', 'reservation.cancelled', 'payment.refund-requested']) {
      await expect(consumer.dispatch({ ...ex[t], id: uuidv7() })).resolves.toBeDefined();
    }
  });

  it('[K1] 실제로 outbox에 남긴 payment 이벤트가 스키마를 통과', async () => {
    const rows = (await db.query(`SELECT topic, payload FROM outbox`)).rows;
    const seen = new Set(rows.map((r) => r.topic));
    for (const t of ['payment.ready', 'payment.completed', 'payment.failed', 'payment.refunded'])
      expect(seen).toContain(t);
    const errors = rows.flatMap((r) => validateEvent(r.payload));
    expect(errors).toEqual([]);
  });
});
