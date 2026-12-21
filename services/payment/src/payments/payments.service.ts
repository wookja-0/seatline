// 결제 도메인: 상태 전이는 이 파일에서만 바꾼다(docs/domain-flows.md "결제 시도 상태 머신").
import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type Payment, type ReservationProjection } from '../generated/prisma/client';
import { CONFIG, Config } from '../config';
import { AppError } from '../common/errors';
import { logger } from '../common/logger';
import { toKst } from '../common/time';
import { uuidv7 } from '../common/uuid';
import { addOutbox } from '../kafka/outbox';
import { PgClient, PgError, PgTimeout } from '../pg/pg.client';
import { PrismaService } from '../prisma.service';
import { attempts, confirmSeconds, reconciled, refunds, results } from './metrics';

type Tx = Prisma.TransactionClient;
const METHODS = ['card', 'easy', 'bank'];
const FAIL_CODES: Record<string, string> = {
  USER_CANCELED: 'USER_CANCELED',
  CARD_DECLINED: 'CARD_DECLINED',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  SESSION_EXPIRED: 'EXPIRED',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SeatRef {
  seatId: string;
  zone: string;
  row: string;
  no: number;
  grade: string;
  price: number;
}
export interface HeldData {
  reservationId: string;
  code: string;
  userId: string;
  eventTitle?: string;
  seats: SeatRef[];
  amount: number;
  holdExpiresAt: string;
}
export interface CancelledData extends Omit<HeldData, 'holdExpiresAt'> {
  reason: string;
  cancelledAt: string;
}
export interface RefundRequestedData {
  reservationId: string;
  paymentId: string;
  amount: number;
}

export function view(p: Payment) {
  const k = (d: Date | null) => (d ? toKst(d) : null);
  return {
    id: p.id,
    reservationId: p.reservationId,
    method: p.method,
    amount: p.amount,
    status: p.status,
    failureCode: p.failureCode,
    pgSessionId: p.pgSessionId,
    createdAt: toKst(p.createdAt),
    authorizedAt: k(p.authorizedAt),
    confirmedAt: k(p.confirmedAt),
    refundedAt: k(p.refundedAt),
  };
}

/** "겨울 재즈 나이트 · R석 2매" (등급이 섞이면 "VIP석 1매, R석 1매") */
export function orderName(title: string | undefined, seats: SeatRef[]) {
  const counts = new Map<string, number>();
  for (const s of seats) counts.set(s.grade, (counts.get(s.grade) ?? 0) + 1);
  const g = [...counts].map(([grade, n]) => `${grade}석 ${n}매`).join(', ');
  return title ? `${title} · ${g}` : g;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pg: PgClient,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  now = () => new Date();

  private checkoutUrl(p: Payment) {
    return `/pg/checkout/${p.pgSessionId}`;
  }

  private async owned(userId: string, id: string): Promise<Payment> {
    if (!UUID.test(id)) throw new AppError(404, 'NOT_FOUND', '결제를 찾을 수 없어요.');
    const p = await this.prisma.payment.findUnique({ where: { id } });
    if (!p) throw new AppError(404, 'NOT_FOUND', '결제를 찾을 수 없어요.');
    if (p.userId !== userId) throw new AppError(403, 'FORBIDDEN', '권한이 없어요.');
    return p;
  }

  // ---- 결제 시작 ---------------------------------------------------------
  async start(userId: string, reservationId: string, method: string) {
    if (!UUID.test(reservationId ?? '') || !METHODS.includes(method)) {
      throw new AppError(400, 'VALIDATION_FAILED', '입력값을 확인해 주세요.', {
        fields: { reservationId: '예약 ID', method: 'card, easy, bank 중 하나' },
      });
    }
    const proj = await this.prisma.reservationProjection.findUnique({ where: { reservationId } });
    if (!proj) {
      throw new AppError(409, 'RESERVATION_NOT_READY', '예약 정보를 준비하고 있어요.', undefined, {
        'Retry-After': '1',
      });
    }
    if (proj.userId !== userId) throw new AppError(403, 'FORBIDDEN', '권한이 없어요.');
    const remaining = proj.holdExpiresAt.getTime() - this.now().getTime();
    if (proj.status !== 'HELD' || remaining <= 0) throw new AppError(409, 'HOLD_EXPIRED', '선점 시간이 지났어요.');
    if (remaining < this.config.minRemainingMs) {
      throw new AppError(409, 'HOLD_TOO_SHORT', '선점 시간이 얼마 남지 않아 결제를 시작할 수 없어요.');
    }
    const inProgress = () =>
      this.prisma.payment.findFirst({ where: { reservationId, status: { in: ['READY', 'CONFIRMING'] } } });
    const busy = (p: Payment) =>
      new AppError(409, 'PAYMENT_IN_PROGRESS', '진행 중인 결제가 있어요.', {
        checkoutUrl: this.checkoutUrl(p),
        paymentId: p.id,
      });
    const existing = await inProgress();
    if (existing) throw busy(existing);

    const id = uuidv7();
    try {
      await this.prisma.payment.create({
        data: { id, reservationId, userId, method, amount: proj.amount, status: 'READY' },
      });
    } catch (e) {
      // 진행 중 시도 1건 제한은 DB 부분 유니크 인덱스가 막는다(R7)
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const other = await inProgress();
        if (other) throw busy(other);
      }
      throw e;
    }
    let session: { sessionId: string };
    try {
      session = await this.pg.createSession({
        paymentId: id,
        orderId: proj.code,
        orderName: proj.orderName,
        amount: proj.amount,
        method,
        successUrl: `${this.config.publicBaseUrl}/payments/success`,
        failUrl: `${this.config.publicBaseUrl}/payments/fail`,
        expiresAt: toKst(proj.holdExpiresAt),
      });
    } catch (e) {
      await this.prisma.payment.delete({ where: { id } });
      logger.error({ err: String(e), payment_id: id }, 'mock-pg 세션 생성 실패');
      throw new AppError(503, 'PG_UNAVAILABLE', '결제창을 열 수 없어요. 잠시 후 다시 시도해 주세요.');
    }
    const p = await this.prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({ where: { id }, data: { pgSessionId: session.sessionId } });
      await addOutbox(tx, 'payment.ready', reservationId, {
        paymentId: id,
        reservationId,
        userId,
        method,
        amount: proj.amount,
        sessionId: session.sessionId,
      });
      return p;
    });
    attempts.labels(method).inc();
    logger.info({ payment_id: id, reservation_id: reservationId }, 'payment ready');
    return { paymentId: id, checkoutUrl: this.checkoutUrl(p), expiresAt: toKst(proj.holdExpiresAt) };
  }

  // ---- 상태 전이 + 이벤트(한 트랜잭션) -------------------------------------
  private async finishFailed(tx: Tx, p: Payment, reason: string, status: 'FAILED' | 'EXPIRED' = 'FAILED') {
    const updated = await tx.payment.update({ where: { id: p.id }, data: { status, failureCode: reason } });
    await addOutbox(tx, 'payment.failed', p.reservationId, {
      paymentId: p.id,
      reservationId: p.reservationId,
      userId: p.userId,
      method: p.method,
      amount: p.amount,
      reason,
      countsAsFailure: reason !== 'USER_CANCELED',
    });
    results.labels(status === 'EXPIRED' ? 'expired' : 'failed', reason).inc();
    return updated;
  }

  private async finishDone(tx: Tx, p: Payment, approvedAt: Date) {
    const updated = await tx.payment.update({ where: { id: p.id }, data: { status: 'DONE', confirmedAt: approvedAt } });
    await addOutbox(tx, 'payment.completed', p.reservationId, {
      paymentId: p.id,
      reservationId: p.reservationId,
      userId: p.userId,
      method: p.method,
      amount: p.amount,
      approvedAt: toKst(approvedAt),
    });
    results.labels('done', '').inc();
    return updated;
  }

  /** 다른 요청이 이미 바꿨으면 null(조건부 갱신으로 경쟁 방지) */
  private async transition(
    id: string,
    from: string[],
    fn: (tx: Tx, p: Payment) => Promise<Payment>,
  ): Promise<Payment | null> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id::text FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
      if (rows.length === 0) return null;
      const p = await tx.payment.findUniqueOrThrow({ where: { id } });
      if (!from.includes(p.status)) return null;
      return fn(tx, p);
    });
  }

  // ---- 승인 ---------------------------------------------------------------
  async confirm(
    userId: string,
    paymentId: string,
    pgToken: string,
    amount: number,
  ): Promise<{ paymentId: string; status: string; reservationId: string }> {
    let p = await this.owned(userId, paymentId); // R8: 다른 사용자 403
    const done = (x: Payment) => ({ paymentId: x.id, status: x.status, reservationId: x.reservationId });
    if (p.status === 'DONE' || p.status === 'REFUNDED') return done(p); // R3: 멱등
    if (p.status === 'EXPIRED') throw new AppError(409, 'HOLD_EXPIRED', '선점 시간이 지났어요.');
    if (p.status === 'FAILED') {
      if (p.failureCode === 'AMOUNT_MISMATCH')
        throw new AppError(422, 'AMOUNT_MISMATCH', '결제 정보가 올바르지 않아요.');
      throw new AppError(402, 'CONFIRM_FAILED', '결제 승인이 되지 않았어요.');
    }
    // R4: 금액 검증(예약 스냅샷 금액)
    if (amount !== p.amount) {
      await this.transition(p.id, ['READY'], (tx, x) => this.finishFailed(tx, x, 'AMOUNT_MISMATCH'));
      throw new AppError(422, 'AMOUNT_MISMATCH', '결제 정보가 올바르지 않아요.');
    }
    // R2: 선점이 끝났으면 승인 호출 자체를 하지 않는다(청구 없음)
    const proj = await this.prisma.reservationProjection.findUnique({ where: { reservationId: p.reservationId } });
    if (p.status === 'READY' && (!proj || proj.status !== 'HELD' || proj.holdExpiresAt <= this.now())) {
      await this.transition(p.id, ['READY'], (tx, x) => this.finishFailed(tx, x, 'EXPIRED', 'EXPIRED'));
      throw new AppError(409, 'HOLD_EXPIRED', '선점 시간이 지났어요.');
    }
    const moved = await this.transition(p.id, ['READY'], (tx, x) =>
      tx.payment.update({ where: { id: x.id }, data: { status: 'CONFIRMING', authorizedAt: this.now() } }),
    );
    p = moved ?? (await this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } }));
    if (p.status !== 'CONFIRMING') return this.confirm(userId, paymentId, pgToken, amount);

    const end = confirmSeconds.startTimer();
    try {
      const r = await this.pg.confirm(p.id, pgToken, amount); // Idempotency-Key = paymentId
      end();
      const final = await this.transition(p.id, ['CONFIRMING'], (tx, x) =>
        this.finishDone(tx, x, new Date(r.approvedAt)),
      );
      logger.info({ payment_id: p.id, reservation_id: p.reservationId }, 'payment confirmed');
      return done(final ?? (await this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } })));
    } catch (e) {
      end();
      if (e instanceof PgTimeout) {
        // PG_CONFIRM_TIMEOUT 초과: CONFIRMING 유지 → reconciler가 정리
        logger.warn({ payment_id: p.id }, 'mock-pg 승인 시간 초과, reconciler가 정리');
        return { paymentId: p.id, status: 'CONFIRMING', reservationId: p.reservationId };
      }
      if (!(e instanceof PgError)) throw e;
      logger.warn({ payment_id: p.id, pg_status: e.status, pg_code: e.code }, 'mock-pg 승인 실패');
      await this.transition(p.id, ['CONFIRMING'], (tx, x) => this.finishFailed(tx, x, 'CONFIRM_FAILED'));
      throw new AppError(402, 'CONFIRM_FAILED', '결제 승인이 되지 않았어요.');
    }
  }

  // ---- 결제창에서 실패·취소로 돌아옴 ------------------------------------------
  async fail(userId: string, paymentId: string, code: string) {
    const p = await this.owned(userId, paymentId);
    const reason = FAIL_CODES[code];
    if (!reason)
      throw new AppError(400, 'VALIDATION_FAILED', '입력값을 확인해 주세요.', {
        fields: { code: Object.keys(FAIL_CODES).join(', ') },
      });
    const x = await this.transition(p.id, ['READY'], (tx, y) =>
      this.finishFailed(tx, y, reason, reason === 'EXPIRED' ? 'EXPIRED' : 'FAILED'),
    );
    const cur = x ?? (await this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } }));
    return { paymentId: cur.id, status: cur.status, reservationId: cur.reservationId };
  }

  async get(userId: string, id: string) {
    return view(await this.owned(userId, id));
  }

  async list(userId: string, reservationId?: string) {
    if (reservationId !== undefined && !UUID.test(reservationId)) return { items: [] };
    const items = await this.prisma.payment.findMany({
      where: { userId, ...(reservationId ? { reservationId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return { items: items.map(view) };
  }

  // ---- 이벤트 처리(컨슈머) — inbox 기록과 같은 트랜잭션 ------------------------
  /** 처리했으면 true, 이미 처리한 이벤트면 false */
  private async inbox(tx: Tx, eventId: string): Promise<boolean> {
    const n = await tx.$executeRaw`INSERT INTO processed_events (id) VALUES (${eventId}::uuid) ON CONFLICT DO NOTHING`;
    return n === 1;
  }

  async seen(eventId: string) {
    return !!(await this.prisma.processedEvent.findUnique({ where: { id: eventId } }));
  }

  /** reservation.held → 프로젝션 생성. 취소가 먼저 와 있으면 무시(토픽 간 순서 보장 없음, PY1) */
  async onHeld(eventId: string, d: HeldData) {
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.inbox(tx, eventId))) return false;
      const existing = await tx.reservationProjection.findUnique({ where: { reservationId: d.reservationId } });
      if (existing) return true;
      await tx.reservationProjection.create({
        data: {
          reservationId: d.reservationId,
          userId: d.userId,
          code: d.code,
          orderName: orderName(d.eventTitle, d.seats),
          eventTitle: d.eventTitle ?? '',
          amount: d.amount,
          holdExpiresAt: new Date(d.holdExpiresAt),
          status: 'HELD',
        },
      });
      return true;
    });
  }

  /** reservation.cancelled → 프로젝션 CANCELLED, 진행 중 READY 시도는 EXPIRED + 세션 무효화(PY9) */
  async onCancelled(eventId: string, d: CancelledData) {
    const expired: Payment[] = [];
    const handled = await this.prisma.$transaction(async (tx) => {
      if (!(await this.inbox(tx, eventId))) return false;
      await tx.reservationProjection.upsert({
        where: { reservationId: d.reservationId },
        create: {
          reservationId: d.reservationId,
          userId: d.userId,
          code: d.code,
          orderName: orderName(d.eventTitle, d.seats ?? []),
          eventTitle: d.eventTitle ?? '',
          amount: d.amount,
          holdExpiresAt: new Date(d.cancelledAt),
          status: 'CANCELLED',
        },
        update: { status: 'CANCELLED', updatedAt: new Date() },
      });
      const ready = await tx.payment.findMany({ where: { reservationId: d.reservationId, status: 'READY' } });
      for (const p of ready) expired.push(await this.finishFailed(tx, p, 'EXPIRED', 'EXPIRED'));
      return true;
    });
    for (const p of expired) {
      if (p.pgSessionId)
        await this.pg
          .expireSession(p.pgSessionId)
          .catch((e) => logger.warn({ err: String(e), payment_id: p.id }, '세션 무효화 실패'));
    }
    return handled;
  }

  /** payment.refund-requested → mock-pg 취소(Idempotency-Key refund-{id}) → REFUNDED, payment.refunded(PY10) */
  async onRefundRequested(eventId: string, d: RefundRequestedData) {
    if (await this.seen(eventId)) return false;
    const p = await this.prisma.payment.findUnique({ where: { id: d.paymentId } });
    if (!p || p.status !== 'DONE') {
      await this.prisma.$transaction((tx) => this.inbox(tx, eventId));
      if (!p) logger.warn({ payment_id: d.paymentId }, '환불 요청: 결제 없음');
      return true;
    }
    await this.pg.cancel(p.id, p.amount); // 실패하면 throw → 컨슈머가 재시도
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.inbox(tx, eventId))) return false;
      const cur = await tx.payment.findUniqueOrThrow({ where: { id: p.id } });
      if (cur.status !== 'DONE') return true;
      const refundedAt = this.now();
      await tx.payment.update({ where: { id: p.id }, data: { status: 'REFUNDED', refundedAt } });
      const proj = await tx.reservationProjection.findUnique({ where: { reservationId: p.reservationId } });
      await addOutbox(tx, 'payment.refunded', p.reservationId, {
        paymentId: p.id,
        reservationId: p.reservationId,
        code: proj?.code ?? '',
        eventTitle: proj?.eventTitle ?? '',
        userId: p.userId,
        amount: p.amount,
        method: p.method,
        refundedAt: toKst(refundedAt),
      });
      refunds.inc();
      logger.info({ payment_id: p.id, reservation_id: p.reservationId }, 'payment refunded');
      return true;
    });
  }

  // ---- reconciler: 오래된 CONFIRMING 정리(R6, PY11) --------------------------
  async reconcile(): Promise<number> {
    const before = new Date(this.now().getTime() - this.config.reconcileAfterMs);
    const stuck = await this.prisma.payment.findMany({
      where: { status: 'CONFIRMING', authorizedAt: { lt: before } },
      take: 100,
    });
    for (const p of stuck) {
      let pgStatus: string;
      let approvedAt: string | null = null;
      try {
        const r = await this.pg.get(p.id);
        pgStatus = r.status;
        approvedAt = r.approvedAt;
      } catch (e) {
        if (!(e instanceof PgError && e.status === 404)) {
          logger.warn({ err: String(e), payment_id: p.id }, 'reconciler: mock-pg 조회 실패');
          continue;
        }
        pgStatus = 'NOT_FOUND';
      }
      if (pgStatus === 'DONE' || pgStatus === 'CANCELED') {
        await this.transition(p.id, ['CONFIRMING'], (tx, x) =>
          this.finishDone(tx, x, approvedAt ? new Date(approvedAt) : this.now()),
        );
        reconciled.labels('done').inc();
      } else {
        await this.transition(p.id, ['CONFIRMING'], (tx, x) => this.finishFailed(tx, x, 'CONFIRM_FAILED'));
        reconciled.labels('failed').inc();
      }
      logger.info({ payment_id: p.id, pg_status: pgStatus }, 'reconciled');
    }
    return stuck.length;
  }
}

export type { ReservationProjection };
