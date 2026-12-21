import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { "aria-label": string; size?: 36 | 44; pressed?: boolean };

export function IconButton({ size = 36, pressed, className, children, ...rest }: Props) {
  const toggle = pressed !== undefined;
  return (
    <button
      type="button"
      aria-pressed={toggle ? pressed : undefined}
      className={cn(
        "inline-flex items-center justify-center shrink-0 transition-colors",
        size === 36 ? "size-9 rounded-lg bg-fill text-ink-muted hover:bg-line" : "size-11 rounded-btn border",
        size === 44 && toggle && pressed && "bg-brand text-white border-brand",
        size === 44 && (!toggle || !pressed) && "bg-white text-ink-muted border-line-strong hover:bg-fill",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
