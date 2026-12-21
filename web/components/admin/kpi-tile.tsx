import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";

const subCls = {
  good: "text-success font-semibold",
  bad: "text-brand-strong font-semibold",
  neutral: "text-ink-muted",
};

export function KpiTile({
  label,
  value,
  unit,
  sub,
  tone = "neutral",
  testId,
}: {
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: keyof typeof subCls;
  testId?: string;
}) {
  return (
    <Card data-testid={testId} className="px-5.5 py-5 flex flex-col gap-2">
      <span className="text-sm text-ink-muted">{label}</span>
      <span className="text-[30px] font-extrabold tracking-title num">
        {value}
        {unit && <span className="text-base text-ink-muted">{unit}</span>}
      </span>
      {sub && <span className={cn("text-[13px]", subCls[tone])}>{sub}</span>}
    </Card>
  );
}
