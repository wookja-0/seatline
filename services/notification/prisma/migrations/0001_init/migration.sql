CREATE TABLE "processed_events" (
    "id" UUID NOT NULL PRIMARY KEY,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 같은 이벤트는 최대 1통(docs/notification.md)
CREATE TABLE "sent_mails" (
    "event_id" UUID NOT NULL PRIMARY KEY,
    "mail_type" TEXT NOT NULL CHECK ("mail_type" IN ('M1', 'M2', 'M3', 'M4')),
    "to_email" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- make dlq-replay 로 재처리한 DLQ 이벤트 표시
CREATE TABLE "dlq_replays" (
    "event_id" UUID NOT NULL PRIMARY KEY,
    "replayed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" TEXT NOT NULL
);
