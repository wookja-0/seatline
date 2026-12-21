import Link from "next/link";
import { cn } from "@/lib/cn";

export function SegmentedTabs({
  tabs,
}: {
  tabs: { label: string; href: string; selected: boolean; testId: string }[];
}) {
  return (
    <div role="tablist" className="grid grid-cols-2 bg-fill rounded-btn p-1">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          role="tab"
          aria-selected={t.selected}
          data-testid={t.testId}
          className={cn(
            "h-11 rounded-btn-sm text-[15px] font-bold grid place-items-center",
            t.selected ? "bg-white text-ink shadow-seg" : "text-ink-muted",
          )}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
