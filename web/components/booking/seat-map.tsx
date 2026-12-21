import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import { gradeText, type Grade } from "@/lib/status";
import type { SeatMapData } from "@/lib/types";
import { SeatButton } from "./seat-button";

export function SeatMap({
  data,
  picked,
  onToggle,
}: {
  data: SeatMapData;
  picked: Set<string>;
  onToggle: (seatId: string) => void;
}) {
  const split = data.zone === "2F" ? 14 : 7; // 1층은 7·8번 사이 통로
  return (
    <Card className="p-4 pt-6 pb-7 overflow-x-auto flex flex-col items-center-safe gap-5" data-testid="seat-map">
      <div aria-hidden="true" className="h-2 w-3/5 max-w-[440px] rounded-full bg-line-strong" />
      <div className="flex flex-col gap-1.5">
        {data.rows.map((r, i) => {
          const gradeChange = i > 0 && data.rows[i - 1].grade !== r.grade;
          const label = (
            <span className={cn("w-5 text-center text-[13px] font-extrabold", gradeText[r.grade as Grade])}>
              {r.name}
            </span>
          );
          const seat = (s: (typeof r.seats)[number]) => (
            <SeatButton
              key={s.seatId}
              zone={data.zone}
              row={r.name}
              no={s.no}
              grade={r.grade as Grade}
              state={
                picked.has(s.seatId)
                  ? "picked"
                  : s.state === "AVAILABLE"
                    ? "open"
                    : s.state === "HELD"
                      ? "held"
                      : "sold"
              }
              onToggle={() => onToggle(s.seatId)}
            />
          );
          return (
            <div key={r.name} className={cn("flex items-center gap-2", gradeChange && "mt-3")}>
              {label}
              <div className="flex gap-1.5">{r.seats.slice(0, split).map(seat)}</div>
              <span aria-hidden="true" className="w-[18px] flex-none" />
              <div className="flex gap-1.5">{r.seats.slice(split).map(seat)}</div>
              {label}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
