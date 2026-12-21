-- name: GetSeatStates :many
SELECT * FROM seat_states WHERE seat_id = ANY(@seat_ids::uuid[]);

-- name: HoldSeat :execrows
UPDATE seat_states SET state = 'HELD', reservation_id = @reservation_id, version = version + 1
WHERE seat_id = @seat_id AND version = @version AND state = 'AVAILABLE';

-- name: SetSeatState :one
UPDATE seat_states SET state = @state, reservation_id = sqlc.narg(reservation_id), version = version + 1
WHERE seat_id = @seat_id
RETURNING *;

-- name: FindActiveHold :one
SELECT id FROM reservations WHERE user_id = $1 AND show_id = $2 AND status = 'HELD' LIMIT 1;

-- name: InsertReservation :exec
INSERT INTO reservations (id, code, user_id, show_id, event_id, amount, status, hold_expires_at, held_at)
VALUES ($1, $2, $3, $4, $5, $6, 'HELD', $7, $8);

-- name: InsertReservationSeat :exec
INSERT INTO reservation_seats (reservation_id, seat_id, zone, "row", no, grade, price)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: ConfirmReservation :exec
UPDATE reservations SET status = 'CONFIRMED', confirmed_at = $2, payment_id = sqlc.narg(payment_id) WHERE id = $1;

-- name: GetReservation :one
SELECT * FROM reservations WHERE id = $1;

-- name: GetReservationForUpdate :one
SELECT * FROM reservations WHERE id = $1 FOR UPDATE;

-- name: ListReservationsByUser :many
SELECT * FROM reservations
WHERE user_id = $1 AND (sqlc.narg(status)::text IS NULL OR status = sqlc.narg(status))
ORDER BY held_at DESC LIMIT 100;

-- name: ListReservationSeats :many
SELECT * FROM reservation_seats WHERE reservation_id = ANY(@ids::uuid[]) ORDER BY reservation_id, zone, "row", no;

-- name: InsertOutbox :exec
INSERT INTO outbox (id, topic, key, payload, traceparent) VALUES ($1, $2, $3, $4, $5);

-- name: LockPendingOutbox :many
SELECT * FROM outbox WHERE published_at IS NULL ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED;

-- name: MarkOutboxPublished :exec
UPDATE outbox SET published_at = now() WHERE id = ANY(@ids::uuid[]);

-- name: CountPendingOutbox :one
SELECT count(*) FROM outbox WHERE published_at IS NULL;

-- name: InsertSeatState :execrows
INSERT INTO seat_states (seat_id, show_id, zone, grade) VALUES ($1, $2, $3, $4) ON CONFLICT (seat_id) DO NOTHING;

-- name: InsertProcessedEvent :execrows
INSERT INTO processed_events (id) VALUES ($1) ON CONFLICT (id) DO NOTHING;

-- name: RecordPaymentFailure :one
UPDATE reservations
SET payment_failures = payment_failures + CASE WHEN @counts::bool THEN 1 ELSE 0 END,
    last_payment_failure = @reason
WHERE id = @id
RETURNING payment_failures;

-- name: CancelReservation :exec
UPDATE reservations SET status = 'CANCELLED', reason = @reason, cancelled_at = @cancelled_at WHERE id = @id;
