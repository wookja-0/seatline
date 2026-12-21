// API 응답 타입(docs/api.md)
export type EventStatus = "OPEN" | "SOON" | "SOLDOUT";
export type GradeKey = "VIP" | "R" | "S";

export interface EventItem {
  id: string;
  title: string;
  titleEn: string;
  genre: string;
  venue: string;
  startDate: string;
  endDate: string;
  priceFrom: number;
  status: EventStatus;
  openAt: string;
  posterColor: string;
  posterMotif: "rings" | "stripes" | "sun" | "strings" | "arch";
  featured: boolean;
}

export interface ShowSummary {
  id: string;
  startsAt: string;
  left: Record<GradeKey, number>;
  total: Record<GradeKey, number>;
  soldOut: boolean;
}

export interface EventDetail extends EventItem {
  ageRating: string;
  runningMinutes: number;
  intermissionMinutes: number;
  grades: { grade: GradeKey; price: number }[];
  shows: ShowSummary[];
}

export type SeatState = "AVAILABLE" | "HELD" | "SOLD";
export interface SeatMapData {
  showId: string;
  zone: string;
  rows: { name: string; grade: GradeKey; seats: { no: number; seatId: string; state: SeatState }[] }[];
  zones: { id: string; name: string; left: number }[];
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: "user" | "admin";
}

export interface Reservation {
  id: string;
  code: string;
  showId: string;
  eventId: string;
  eventTitle: string;
  venue: string;
  startsAt: string;
  seats: { seatId: string; zone: string; row: string; no: number; grade: GradeKey; price: number }[];
  amount: number;
  status: "HELD" | "CONFIRMED" | "CANCELLED";
  reason: "EXPIRED" | "PAYMENT_FAILED" | "USER_CANCELED" | "REFUNDED" | null;
  holdExpiresAt: string;
  paymentFailures: number;
  lastPaymentFailure: string | null;
  heldAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
}

export interface Payment {
  id: string;
  reservationId: string;
  method: "card" | "easy" | "bank";
  amount: number;
  status: "READY" | "CONFIRMING" | "DONE" | "FAILED" | "EXPIRED" | "REFUNDED";
  failureCode: string | null;
  createdAt: string;
  authorizedAt: string | null;
  confirmedAt: string | null;
  refundedAt: string | null;
}

// analytics(docs/api.md "analytics"). 비율은 0~1
export interface SalesReport {
  asOf: string;
  sold: number;
  capacity: number;
  soldRate: number;
  revenue: number;
  payment: { attempts: number; completed: number; declined: number; abandoned: number; successRate: number };
  grades: { grade: GradeKey; sold: number; capacity: number; rate: number }[];
  shows: {
    showId: string;
    startsAt: string;
    sold: number;
    left: number;
    rate: number;
    revenue: number;
    paymentFailures: number;
  }[];
}

export interface HourlyReport {
  openAt: string;
  buckets: { hour: string; count: number }[];
}

export interface QueueStats {
  waiting: number;
  peakWaiting: number;
  admitRate: number;
  etaSeconds: number;
}
