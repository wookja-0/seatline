import { ProgressBar } from "@/components/ui/progress-bar";
import { count, percent } from "@/lib/format";
import { gradeFill } from "@/lib/status";
import type { SalesReport } from "@/lib/types";

export function GradeRateBars({ grades }: { grades: SalesReport["grades"] }) {
  return (
    <div className="flex flex-col gap-[18px]">
      {grades.map((g) => {
        // API rate는 소수 4자리로 반올림돼 있어(0.5765) 표시가 한 자리 어긋날 수 있다 → 판매·전체 수로 직접 계산
        const rate = g.capacity ? g.sold / g.capacity : 0;
        return (
          <div key={g.grade} className="flex flex-col gap-1.5" data-testid={`grade-rate-${g.grade}`}>
            <div className="flex justify-between gap-3 text-sm">
              <span>{g.grade}석</span>
              <span className="num">
                {count(g.sold)} / {count(g.capacity)} · {percent(rate)}
              </span>
            </div>
            <ProgressBar size="lg" value={rate * 100} fillClass={gradeFill[g.grade]} label={`${g.grade}석 판매율`} />
          </div>
        );
      })}
    </div>
  );
}
