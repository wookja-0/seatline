-- +goose Up
CREATE TABLE events (
    id                   uuid PRIMARY KEY,
    title                text NOT NULL,
    title_en             text NOT NULL,
    genre                text NOT NULL,
    venue                text NOT NULL,
    start_date           date NOT NULL,
    end_date             date NOT NULL,
    age_rating           text NOT NULL,
    running_minutes      int  NOT NULL,
    intermission_minutes int  NOT NULL DEFAULT 0,
    open_at              timestamptz NOT NULL,
    poster_color         text NOT NULL,
    poster_motif         text NOT NULL,
    featured             boolean NOT NULL DEFAULT false
);

CREATE TABLE grade_prices (
    event_id uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    grade    text NOT NULL CHECK (grade IN ('VIP', 'R', 'S')),
    price    int  NOT NULL CHECK (price >= 0),
    PRIMARY KEY (event_id, grade)
);

CREATE TABLE shows (
    id        uuid PRIMARY KEY,
    event_id  uuid NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    starts_at timestamptz NOT NULL
);
CREATE INDEX shows_event_id_idx ON shows (event_id);

CREATE TABLE seats (
    id      uuid PRIMARY KEY,
    show_id uuid NOT NULL REFERENCES shows (id) ON DELETE CASCADE,
    zone    text NOT NULL CHECK (zone IN ('A', 'B', 'C', '2F')),
    "row"   text NOT NULL,
    no      int  NOT NULL,
    grade   text NOT NULL CHECK (grade IN ('VIP', 'R', 'S')),
    UNIQUE (show_id, zone, "row", no)
);

-- +goose Down
DROP TABLE seats;
DROP TABLE shows;
DROP TABLE grade_prices;
DROP TABLE events;
