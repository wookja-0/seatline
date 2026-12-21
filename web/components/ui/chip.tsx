import { cn } from "@/lib/cn";

export function FilterChip({
  label,
  count,
  on,
  onClick,
  testId,
}: {
  label: string;
  count: number;
  on: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "h-10 px-3.5 rounded-full text-sm font-bold border transition-colors",
        on ? "bg-ink text-white border-ink" : "bg-white text-ink border-line-strong hover:bg-fill",
      )}
    >
      {label} <span className="opacity-60 num">{count}</span>
    </button>
  );
}
