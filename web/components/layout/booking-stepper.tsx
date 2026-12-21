import { cn } from "@/lib/cn";
import { CheckIcon } from "@/components/ui/icons";

const STEPS = ["대기열", "좌석 선택", "결제", "완료"];

export function BookingStepper({
  current,
  completed,
  failure,
  hideLinesOnMobile,
}: {
  current: 1 | 2 | 3 | 4;
  completed?: boolean;
  failure?: { step: number; label: string };
  /** 결과 화면: 640 미만에서 연결선을 숨겨 로고와 한 줄에(reference Reservation `.res-line`) */
  hideLinesOnMobile?: boolean;
}) {
  return (
    <ol aria-label="예매 단계" className="flex flex-wrap items-center gap-2.5 text-sm font-bold">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = completed || n < current;
        const isCur = !completed && n === current;
        const failed = failure?.step === n;
        return (
          <li key={label} className="flex items-center gap-2.5" aria-current={isCur ? "step" : undefined}>
            {i > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  "h-0.5 w-7 max-sm:w-4",
                  hideLinesOnMobile && "max-sm:hidden",
                  n <= current || completed ? "bg-ink" : "bg-line-strong",
                )}
              />
            )}
            <span
              className={cn(
                "size-[26px] rounded-full inline-flex items-center justify-center text-[13px] num",
                done && !failed && "bg-ink text-white",
                (isCur || failed) && "bg-brand text-white",
                !done && !isCur && !failed && "border-[1.5px] border-line-strong text-ink-muted",
              )}
            >
              {done && !failed ? <CheckIcon size={14} /> : n}
            </span>
            <span className={cn(isCur || failed ? "text-ink" : "text-ink-muted hidden sm:inline")}>
              {failed ? failure!.label : label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
