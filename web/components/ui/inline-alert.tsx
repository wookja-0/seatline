import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { AlertCircle, XIcon } from "./icons";

export function InlineAlert({
  tone,
  title,
  children,
  onClose,
  compact,
  className,
  ...rest
}: {
  tone: "error" | "warning";
  title?: string;
  children: ReactNode;
  onClose?: () => void;
  compact?: boolean;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex gap-3 text-sm",
        title ? "items-start" : "items-center",
        tone === "error" &&
          (compact
            ? "bg-brand-soft text-brand-strong rounded-btn-sm px-3.5 py-2.5"
            : "bg-brand-soft border border-brand-line text-brand-strong rounded-tile p-4"),
        tone === "warning" &&
          "bg-warning-soft border border-warning-line text-warning-ink rounded-btn py-2.5 pl-4 pr-2.5",
        className,
      )}
      {...rest}
    >
      <AlertCircle size={compact ? 16 : title ? 20 : 18} className={cn("flex-none", title && "mt-px")} />
      <div className={cn("flex-1 min-w-0", title && "flex flex-col gap-1 leading-normal")}>
        {title && <p className="text-[15px] font-bold">{title}</p>}
        <div>{children}</div>
      </div>
      {onClose && (
        <button
          type="button"
          aria-label="알림 닫기"
          onClick={onClose}
          className="size-9 rounded-lg inline-flex items-center justify-center hover:bg-black/5"
        >
          <XIcon />
        </button>
      )}
    </div>
  );
}
