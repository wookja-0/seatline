-- name: ListEvents :many
-- seed ID는 공연 번호 순 UUIDv7이라 id 순서 = 등록 순서
SELECT * FROM events ORDER BY id;

-- name: GetEvent :one
SELECT * FROM events WHERE id = $1;

-- name: ListGradePrices :many
SELECT * FROM grade_prices ORDER BY event_id, price DESC;

-- name: ListGradePricesByEvent :many
SELECT * FROM grade_prices WHERE event_id = $1 ORDER BY price DESC;

-- name: ListShows :many
SELECT * FROM shows ORDER BY starts_at;

-- name: ListShowsByEvent :many
SELECT * FROM shows WHERE event_id = $1 ORDER BY starts_at;

-- name: GetShow :one
SELECT s.id, s.event_id, s.starts_at, e.title, e.venue, e.open_at
FROM shows s JOIN events e ON e.id = s.event_id
WHERE s.id = $1;

-- name: ListSeatsByShow :many
SELECT id, zone, "row", no, grade FROM seats WHERE show_id = $1 ORDER BY zone, "row", no;

-- name: GetSeatWithPrice :one
SELECT s.id, s.show_id, s.zone, s."row", s.no, s.grade, gp.price
FROM seats s
JOIN shows sh ON sh.id = s.show_id
JOIN grade_prices gp ON gp.event_id = sh.event_id AND gp.grade = s.grade
WHERE s.show_id = $1 AND s.id = $2;

-- name: UpsertEvent :exec
INSERT INTO events (id, title, title_en, genre, venue, start_date, end_date, age_rating, running_minutes,
                    intermission_minutes, open_at, poster_color, poster_motif, featured)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, title_en = EXCLUDED.title_en, genre = EXCLUDED.genre,
    venue = EXCLUDED.venue, start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date,
    age_rating = EXCLUDED.age_rating, running_minutes = EXCLUDED.running_minutes,
    intermission_minutes = EXCLUDED.intermission_minutes, open_at = EXCLUDED.open_at,
    poster_color = EXCLUDED.poster_color, poster_motif = EXCLUDED.poster_motif, featured = EXCLUDED.featured;

-- name: UpsertGradePrice :exec
INSERT INTO grade_prices (event_id, grade, price) VALUES ($1, $2, $3)
ON CONFLICT (event_id, grade) DO UPDATE SET price = EXCLUDED.price;

-- name: UpsertShow :exec
INSERT INTO shows (id, event_id, starts_at) VALUES ($1, $2, $3)
ON CONFLICT (id) DO UPDATE SET starts_at = EXCLUDED.starts_at;

-- name: InsertSeat :exec
INSERT INTO seats (id, show_id, zone, "row", no, grade) VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (id) DO NOTHING;

-- name: CountSeats :one
SELECT count(*) FROM seats WHERE show_id = $1;
