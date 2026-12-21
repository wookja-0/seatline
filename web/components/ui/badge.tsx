import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Tone } from "@/lib/status";

const toneCls: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  neutral: "bg-fill text-ink-muted",
  outline: "bg-white border border-line text-ink-muted",
  dark: "bg-ink text-white",
};
const dotCls: Partial<Record<Tone, string>> = { success: "bg-success-dot", warning: "bg-warning-dot" };

/** 화면 상단 상태 pill(앞에 7px 점) */
export function StatusPill({
  tone,
  children,
  className,
  ...rest
}: {
  tone: Tone;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] font-bold",
        toneCls[tone],
        className,
      )}
      {...rest}
    >
      {dotCls[tone] && <span aria-hidden="true" className={cn("size-[7px] rounded-full", dotCls[tone])} />}
      {children}
    </span>
  );
}

/** 카드·표 안 뱃지 */
export function Badge({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center rounded-badge px-2 py-1 text-xs font-bold", toneCls[tone], className)}
    >
      {children}
    </span>
  );
}
