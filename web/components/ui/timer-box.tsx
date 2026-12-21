import { cn } from "@/lib/cn";
import { countdown } from "@/lib/format";
import { TimerIcon } from "./icons";

export function TimerBox({
  label,
  seconds,
  testId,
  size = "md",
}: {
  label: string;
  seconds: number;
  testId: string;
  size?: "md" | "lg";
}) {
  if (size === "lg") {
    return (
      <div
        data-testid={testId}
        className="rounded-btn-lg bg-brand-soft text-brand-strong px-5 py-4 flex flex-col items-center gap-0.5"
      >
        <span className="text-[13px] font-bold">{label}</span>
        <b className="text-4xl font-extrabold tracking-title num">{countdown(seconds)}</b>
      </div>
    );
  }
  return (
    <div
      data-testid={testId}
      className={cn("flex justify-between items-center rounded-btn bg-brand-soft text-brand-strong px-3.5 py-3")}
    >
      <span className="inline-flex items-center gap-2 text-sm font-bold">
        <TimerIcon />
        {label}
      </span>
      <b className="text-xl leading-6 font-extrabold num">{countdown(seconds)}</b>
    </div>
  );
}
