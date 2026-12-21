-- +goose Up
CREATE TABLE seat_states (
    seat_id        uuid PRIMARY KEY,
    show_id        uuid NOT NULL,
    zone           text NOT NULL,
    grade          text NOT NULL,
    state          text NOT NULL DEFAULT 'AVAILABLE' CHECK (state IN ('AVAILABLE', 'HELD', 'SOLD')),
    reservation_id uuid,
    version        int  NOT NULL DEFAULT 0
);
CREATE INDEX seat_states_show_idx ON seat_states (show_id);

CREATE TABLE reservations (
    id                   uuid PRIMARY KEY,
    code                 text NOT NULL UNIQUE,
    user_id              uuid NOT NULL,
    show_id              uuid NOT NULL,
    event_id             uuid NOT NULL,
    amount               int  NOT NULL CHECK (amount >= 0),
    status               text NOT NULL CHECK (status IN ('HELD', 'CONFIRMED', 'CANCELLED')),
    reason               text CHECK (reason IN ('EXPIRED', 'PAYMENT_FAILED', 'USER_CANCELED', 'REFUNDED')),
    hold_expires_at      timestamptz NOT NULL,
    payment_failures     int  NOT NULL DEFAULT 0,
    last_payment_failure text,
    payment_id           uuid,
    held_at              timestamptz NOT NULL,
    confirmed_at         timestamptz,
    cancelled_at         timestamptz
);
-- 한 사용자는 같은 회차에 HELD 예약을 하나만(ACTIVE_HOLD_EXISTS)
CREATE UNIQUE INDEX reservations_active_hold_uq ON reservations (user_id, show_id) WHERE status = 'HELD';
CREATE INDEX reservations_user_idx ON reservations (user_id, held_at DESC);
CREATE INDEX reservations_held_expiry_idx ON reservations (hold_expires_at) WHERE status = 'HELD';

CREATE TABLE reservation_seats (
    reservation_id uuid NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
    seat_id        uuid NOT NULL,
    zone           text NOT NULL,
    "row"          text NOT NULL,
    no             int  NOT NULL,
    grade          text NOT NULL,
    price          int  NOT NULL,
    PRIMARY KEY (reservation_id, seat_id)
);

CREATE TABLE outbox (
    id           uuid PRIMARY KEY,
    topic        text NOT NULL,
    key          text NOT NULL,
    payload      jsonb NOT NULL,
    traceparent  text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz
);
CREATE INDEX outbox_pending_idx ON outbox (created_at) WHERE published_at IS NULL;

CREATE TABLE processed_events (
    id           uuid PRIMARY KEY,
    processed_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE processed_events;
DROP TABLE outbox;
DROP TABLE reservation_seats;
DROP TABLE reservations;
DROP TABLE seat_states;
