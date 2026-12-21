"""init: inbox, 예약 색인, 판매, 결제 시도, 시간대별 예매, 대기열 입장

Revision ID: 0001
"""

from alembic import op

revision = "0001"
down_revision = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE processed_events (id uuid PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE reservation_index (reservation_id uuid PRIMARY KEY, event_id uuid NOT NULL, show_id uuid NOT NULL);
    CREATE TABLE sales (
        reservation_id uuid PRIMARY KEY, event_id uuid NOT NULL, show_id uuid NOT NULL, amount int NOT NULL,
        grade_counts jsonb NOT NULL, confirmed_at timestamptz NOT NULL, cancelled_at timestamptz);
    CREATE INDEX sales_event_idx ON sales (event_id);
    CREATE TABLE payment_attempts (
        payment_id uuid PRIMARY KEY, reservation_id uuid NOT NULL, event_id uuid, show_id uuid,
        status text NOT NULL, reason text, created_at timestamptz NOT NULL, finished_at timestamptz);
    CREATE INDEX payment_attempts_event_idx ON payment_attempts (event_id);
    CREATE TABLE hourly_sales (event_id uuid NOT NULL, hour_start timestamptz NOT NULL, count int NOT NULL,
        PRIMARY KEY (event_id, hour_start));
    CREATE TABLE queue_admissions (show_id uuid PRIMARY KEY, count bigint NOT NULL);
    """)


def downgrade() -> None:
    op.execute("DROP TABLE queue_admissions, hourly_sales, payment_attempts, sales, reservation_index, processed_events")
