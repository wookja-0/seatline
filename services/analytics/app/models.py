from datetime import datetime

from sqlalchemy import BigInteger, DateTime, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class ProcessedEvent(Base):
    __tablename__ = "processed_events"
    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True)
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ReservationIndex(Base):
    """reservation.held 로 만든 예약 → 공연·회차 색인(결제 이벤트에는 eventId가 없다)"""

    __tablename__ = "reservation_index"
    reservation_id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True)
    event_id: Mapped[str] = mapped_column(UUID(as_uuid=False))
    show_id: Mapped[str] = mapped_column(UUID(as_uuid=False))


class Sale(Base):
    __tablename__ = "sales"
    reservation_id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True)
    event_id: Mapped[str] = mapped_column(UUID(as_uuid=False))
    show_id: Mapped[str] = mapped_column(UUID(as_uuid=False))
    amount: Mapped[int] = mapped_column(Integer)
    grade_counts: Mapped[dict] = mapped_column(JSONB)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PaymentAttempt(Base):
    __tablename__ = "payment_attempts"
    payment_id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True)
    reservation_id: Mapped[str] = mapped_column(UUID(as_uuid=False))
    event_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)
    show_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)
    status: Mapped[str] = mapped_column(String)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class HourlySale(Base):
    __tablename__ = "hourly_sales"
    event_id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True)
    hour_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    count: Mapped[int] = mapped_column(Integer)


class QueueAdmission(Base):
    __tablename__ = "queue_admissions"
    show_id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True)
    count: Mapped[int] = mapped_column(BigInteger)
