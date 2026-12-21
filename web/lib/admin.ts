// 판매 현황(/admin) 화면 계산. 화면은 표시만 한다.
import type { EventItem, HourlyReport, QueueStats, SalesReport } from "./types";

/** 기본 선택 공연: 대표(featured), 없으면 첫 공연 */
export function defaultEventId(items: EventItem[]): string | undefined {
  return (items.find((e) => e.featured) ?? items[0])?.id;
}

/** 0건인 시간대를 빼고 최근 n개(시간 순) */
export function recentHours(buckets: HourlyReport["buckets"], n = 12) {
  return buckets.filter((b) => b.count > 0).slice(-n);
}

/** 막대 높이(px): 값/최댓값 × 190, 최소 4 */
export function barHeight(value: number, max: number) {
  return max > 0 ? Math.max(4, Math.round((value / max) * 190)) : 4;
}

/** 회차들의 대기열: 지금 대기 합계, 최대 대기 중 가장 큰 값. 받은 게 없으면 null */
export function queueSummary(stats: (QueueStats | undefined)[]) {
  const ok = stats.filter((s): s is QueueStats => !!s);
  if (ok.length === 0) return null;
  return {
    waiting: ok.reduce((a, s) => a + s.waiting, 0),
    peak: Math.max(...ok.map((s) => s.peakWaiting)),
  };
}

/** 회차별 현황 합계 행(판매·판매율·매출은 공연 집계값, 잔여·결제 실패는 회차 합) */
export function showTotals(r: SalesReport) {
  return {
    sold: r.sold,
    left: r.shows.reduce((a, s) => a + s.left, 0),
    rate: r.soldRate,
    revenue: r.revenue,
    paymentFailures: r.shows.reduce((a, s) => a + s.paymentFailures, 0),
  };
}
