import { cn } from "@/lib/cn";
import { CheckIcon } from "@/components/ui/icons";

export type StepState = "done" | "active" | "todo";
export interface Step {
  title: string;
  state: StepState;
  at?: string;
}

export function ProcessTimeline({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => {
        const next = steps[i + 1];
        return (
          <li key={s.title} className="flex gap-3.5">
            <div className="flex flex-col items-center">
              <span
                className={cn(
                  "size-6 rounded-full grid place-items-center flex-none",
                  s.state === "done" && "bg-success text-white",
                  s.state === "active" && "border-2 border-warning-dot",
                  s.state === "todo" && "border-2 border-line-strong",
                )}
              >
                {s.state === "done" && <CheckIcon size={13} />}
                {s.state === "active" && <span className="size-2 rounded-full bg-warning-dot" />}
              </span>
              {next && (
                <span
                  className={cn(
                    "w-0.5 flex-1 min-h-5",
                    s.state === "done" && next.state === "done" ? "bg-success" : "bg-line-strong",
                  )}
                />
              )}
            </div>
            <div className={cn("flex-1 flex justify-between", next && "pb-5", s.state === "todo" && "text-ink-muted")}>
              <b className="text-[15px] font-bold">{s.title}</b>
              {s.state === "done" && <span className="text-sm text-ink-muted num">{s.at ?? ""}</span>}
              {s.state === "active" && <span className="text-sm font-semibold text-warning">확인 중</span>}
              {s.state === "todo" && <span className="text-sm">대기</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
