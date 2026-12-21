import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; name: string; error?: string };

export function TextField({ label, name, error, className, ...rest }: Props) {
  const errId = `${name}-error`;
  return (
    <label className={cn("flex flex-col gap-1.5 text-sm font-bold", className)}>
      {label}
      <input
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        className={cn(
          "h-[50px] rounded-btn border px-3.5 text-base font-normal text-ink bg-white placeholder:text-ink-muted/70 outline-none focus:border-ink",
          error ? "border-brand" : "border-line-strong",
        )}
        {...rest}
      />
      {error && (
        <p id={errId} data-testid={`field-error-${name}`} className="text-[13px] font-semibold text-brand-strong">
          {error}
        </p>
      )}
    </label>
  );
}
