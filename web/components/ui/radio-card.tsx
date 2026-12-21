import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function RadioCard({
  checked,
  onSelect,
  children,
  className,
  testId,
}: {
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      data-testid={testId}
      className={cn(
        "flex items-center gap-4 bg-white text-left transition-colors",
        checked ? "border-2 border-ink" : "border border-line-strong hover:bg-fill",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-[22px] flex-none rounded-full border-2 grid place-items-center",
          checked ? "border-brand" : "border-line-strong",
        )}
      >
        {checked && <span className="size-2.5 rounded-full bg-brand" />}
      </span>
      {children}
    </button>
  );
}
