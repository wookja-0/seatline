import { cn } from "@/lib/cn";
import { count } from "@/lib/format";
import { gradeSwatch, type Grade } from "@/lib/status";

export function SeatLegend({ prices }: { prices: { grade: Grade; price: number }[] }) {
  const sw = "size-3.5 rounded-[4px]";
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink-muted">
      {prices.map((p) => (
        <span key={p.grade} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn(sw, "border-[1.5px]", gradeSwatch[p.grade])} />
          {p.grade} <span className="num">{count(p.price)}</span>
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={cn(sw, "bg-brand")} />
        선택
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={cn(sw, "bg-seat-held")} />
        선점 중
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={cn(sw, "bg-seat-sold")} />
        판매 완료
      </span>
    </div>
  );
}
