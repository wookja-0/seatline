import { barHeight, recentHours } from "@/lib/admin";
import { cn } from "@/lib/cn";
import { count } from "@/lib/format";
import type { HourlyReport } from "@/lib/types";

/** 0건인 시간대를 빼고 최근 12개. 최댓값 막대만 brand */
export function HourlyBarChart({ buckets }: { buckets: HourlyReport["buckets"] }) {
  const bars = recentHours(buckets);
  if (bars.length === 0) {
    return (
      <div className="h-60 border-b border-line-strong grid place-items-center text-sm text-ink-muted">
        아직 예매가 없어요
      </div>
    );
  }
  const max = Math.max(...bars.map((b) => b.count));
  const top = bars.find((b) => b.count === max)!;
  return (
    <div className="flex flex-col gap-2">
      <div
        role="img"
        aria-label={`시간대별 예매 매수. ${top.hour}시 ${count(max)}매로 가장 많음`}
        className="grid grid-cols-12 gap-2 items-end h-60 pt-2 border-b border-line-strong"
      >
        {bars.map((b) => (
          <div key={b.hour} className="flex flex-col items-center justify-end gap-1.5 h-full">
            <span className="text-[11px] text-ink-muted num">{count(b.count)}</span>
            <div
              className={cn("w-full max-w-10 rounded-t-md", b.count === max ? "bg-brand" : "bg-navy")}
              style={{ height: barHeight(b.count, max) }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="grid grid-cols-12 gap-2">
        {bars.map((b) => (
          <span key={b.hour} className="text-center text-[11px] text-ink-muted num whitespace-nowrap tracking-title">
            {b.hour}시
          </span>
        ))}
      </div>
    </div>
  );
}
