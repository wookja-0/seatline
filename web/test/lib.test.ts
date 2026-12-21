import { beforeEach, describe, expect, it } from "vitest";
import { clearAdmission, getAdmission, setAdmission } from "@/lib/admission";
import { gradeCount, seatsLong, seatsShort } from "@/lib/seats";
import { reservationStatus } from "@/lib/status";

const seat = (zone: string, row: string, no: number, grade: "VIP" | "R" | "S") => ({
  seatId: `${zone}${row}${no}`,
  zone,
  row,
  no,
  grade,
  price: 1,
});

describe("좌석 표기", () => {
  it("같은 구역·열 묶기", () => {
    const s = [seat("B", "D", 8, "R"), seat("B", "D", 9, "R")];
    expect(seatsLong(s)).toBe("1층 B구역 D열 8번, 9번");
    expect(seatsShort(s)).toBe("1층 B구역 D8, D9");
    expect(gradeCount(s)).toBe("R석 2매");
    expect(seatsShort([seat("2F", "A", 1, "S")])).toBe("2층 A1");
  });
});

describe("예약 상태 표기 매핑", () => {
  it.each([
    ["CONFIRMED", null, false, "예매 확정", "success", undefined],
    ["HELD", null, false, "결제 대기", "warning", undefined],
    ["HELD", null, true, "승인 확인 중", "warning", undefined],
    ["CANCELLED", "PAYMENT_FAILED", false, "취소됨", "neutral", "결제 3회 실패"],
    ["CANCELLED", "EXPIRED", false, "만료", "neutral", "선점 시간 초과"],
    ["CANCELLED", "USER_CANCELED", false, "취소됨", "neutral", "선점 취소"],
    ["CANCELLED", "REFUNDED", false, "취소됨", "neutral", "환불 완료"],
  ])("%s %s", (status, reason, confirming, label, tone, sub) => {
    expect(reservationStatus(status, reason, confirming)).toEqual({ label, tone, ...(sub ? { sub } : {}) });
  });
});

describe("입장 토큰 저장", () => {
  beforeEach(() => sessionStorage.clear());
  it("만료 전만 돌려준다", () => {
    setAdmission("s1", { token: "t", expiresAt: new Date(Date.now() + 60_000).toISOString() });
    expect(getAdmission("s1")?.token).toBe("t");
    setAdmission("s2", { token: "old", expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(getAdmission("s2")).toBeNull();
    clearAdmission("s1");
    expect(getAdmission("s1")).toBeNull();
  });
});
