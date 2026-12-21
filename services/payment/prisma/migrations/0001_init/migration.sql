CREATE TABLE "reservation_projection" (
    "reservation_id" UUID NOT NULL PRIMARY KEY,
    "user_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "order_name" TEXT NOT NULL,
    "event_title" TEXT NOT NULL DEFAULT '',
    "amount" INTEGER NOT NULL,
    "hold_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IN ('HELD', 'CANCELLED')),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "payments" (
    "id" UUID NOT NULL PRIMARY KEY,
    "reservation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "method" TEXT NOT NULL CHECK ("method" IN ('card', 'easy', 'bank')),
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL CHECK ("status" IN ('READY', 'CONFIRMING', 'DONE', 'FAILED', 'EXPIRED', 'REFUNDED')),
    "failure_code" TEXT,
    "pg_session_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "authorized_at" TIMESTAMPTZ(6),
    "confirmed_at" TIMESTAMPTZ(6),
    "refunded_at" TIMESTAMPTZ(6)
);
CREATE INDEX "payments_reservation_id_idx" ON "payments"("reservation_id");
-- 진행 중(READY, CONFIRMING) 시도는 예약당 1건(docs/domain-flows.md, R7)
CREATE UNIQUE INDEX "payments_in_progress_uq" ON "payments"("reservation_id") WHERE "status" IN ('READY', 'CONFIRMING');
CREATE INDEX "payments_confirming_idx" ON "payments"("authorized_at") WHERE "status" = 'CONFIRMING';

CREATE TABLE "outbox" (
    "id" UUID NOT NULL PRIMARY KEY,
    "topic" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "traceparent" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6)
);
CREATE INDEX "outbox_pending_idx" ON "outbox"("created_at") WHERE "published_at" IS NULL;

CREATE TABLE "processed_events" (
    "id" UUID NOT NULL PRIMARY KEY,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
