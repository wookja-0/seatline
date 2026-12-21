import { describe, expect, it } from "vitest";
import { barHeight, defaultEventId, queueSummary, recentHours, showTotals } from "@/lib/admin";
import { percent } from "@/lib/format";
import type { EventItem, SalesReport } from "@/lib/types";

describe("판매 현황 계산", () => {
  it("비율 표기", () => {
    expect(percent(0.574)).toBe("57.4%");
    expect(percent(0.746)).toBe("74.6%");
    expect(percent(0)).toBe("0.0%");
    expect(percent(1)).toBe("100.0%");
    expect(percent(0.4315)).toBe("43.2%"); // 145/336, 부동소수 오차로 43.1이 되지 않게
    expect(percent(0.5735)).toBe("57.4%");
    expect(percent(0.9679)).toBe("96.8%");
  });

  it("기본 공연은 featured, 없으면 첫 공연, 목록이 비면 없음", () => {
    const e = (id: string, featured: boolean) => ({ id, featured }) as EventItem;
    expect(defaultEventId([e("a", false), e("b", true)])).toBe("b");
    expect(defaultEventId([e("a", false), e("c", false)])).toBe("a");
    expect(defaultEventId([])).toBeUndefined();
  });

  it("시간대: 0건을 빼고 최근 12개, 시간 순 유지", () => {
    const hours = ["20", "21", "22", "23", "00", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11"];
    const counts = [412, 233, 148, 97, 61, 38, 22, 14, 0, 0, 0, 9, 12, 41, 60, 5];
    const b = hours.map((hour, i) => ({ hour, count: counts[i] }));
    const r = recentHours(b);
    expect(r).toHaveLength(12);
    expect(r.map((x) => x.hour)).toEqual(["21", "22", "23", "00", "01", "02", "03", "07", "08", "09", "10", "11"]);
    expect(recentHours([])).toEqual([]);
    expect(recentHours([{ hour: "20", count: 0 }])).toEqual([]);
  });

  it("막대 높이: 최댓값 190px, 최소 4px", () => {
    expect(barHeight(412, 412)).toBe(190);
    expect(barHeight(233, 412)).toBe(107);
    expect(barHeight(1, 412)).toBe(4);
    expect(barHeight(0, 0)).toBe(4);
  });

  it("대기열: 지금 대기는 합, 최대는 가장 큰 값, 실패 회차는 뺌, 전부 실패면 null", () => {
    const s = (waiting: number, peakWaiting: number) => ({ waiting, peakWaiting, admitRate: 50, etaSeconds: 0 });
    expect(queueSummary([s(3, 4812), undefined, s(2, 100)])).toEqual({ waiting: 5, peak: 4812 });
    expect(queueSummary([undefined])).toBeNull();
    expect(queueSummary([])).toBeNull();
  });

  it("회차별 합계: 판매 0건이어도 0", () => {
    const show = (left: number, paymentFailures: number) => ({
      showId: "x",
      startsAt: "2027-01-16T19:30:00+09:00",
      sold: 0,
      left,
      rate: 0,
      revenue: 0,
      paymentFailures,
    });
    const r = { sold: 0, soldRate: 0, revenue: 0, shows: [show(1000, 0), show(1000, 2)] } as SalesReport;
    expect(showTotals(r)).toEqual({ sold: 0, left: 2000, rate: 0, revenue: 0, paymentFailures: 2 });
    expect(showTotals({ ...r, shows: [] }).left).toBe(0);
  });
});
