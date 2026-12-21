import { ProgressBar } from "@/components/ui/progress-bar";
import { count } from "@/lib/format";
import { GRADES, gradeFill } from "@/lib/status";
import type { ShowSummary } from "@/lib/types";

export function GradeAvailability({ show }: { show: ShowSummary }) {
  return (
    <div className="flex flex-col gap-3">
      {GRADES.map((g) => (
        <div key={g} className="flex flex-col gap-1.5">
          <div className="flex justify-between text-sm">
            <span className="font-semibold">{g}석</span>
            <span className="text-ink-muted num">
              <b className="text-ink">{count(show.left[g])}</b> / {count(show.total[g])}석
            </span>
          </div>
          <ProgressBar
            value={show.total[g] ? (show.left[g] / show.total[g]) * 100 : 0}
            fillClass={gradeFill[g]}
            label={`${g}석 잔여`}
          />
        </div>
      ))}
    </div>
  );
}
