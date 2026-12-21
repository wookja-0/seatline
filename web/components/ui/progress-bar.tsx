import { cn } from "@/lib/cn";

export function ProgressBar({
  value,
  fillClass = "bg-brand",
  label,
  size = "sm",
}: {
  value: number;
  fillClass?: string;
  label?: string;
  /** sm 6px, lg 10px */
  size?: "sm" | "lg";
}) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(v)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn("rounded-full bg-fill overflow-hidden", size === "lg" ? "h-2.5" : "h-1.5")}
    >
      <div className={cn("h-full rounded-full", fillClass)} style={{ width: `${v}%` }} />
    </div>
  );
}
