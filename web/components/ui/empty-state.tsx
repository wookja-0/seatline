import type { ReactNode } from "react";
import { Card } from "./card";

export function EmptyState({
  variant = "card",
  title,
  icon,
  action,
}: {
  variant?: "card" | "plain";
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  if (variant === "plain") {
    return (
      <Card data-testid="empty-state" className="py-16 text-center text-[15px] text-ink-muted">
        {title}
      </Card>
    );
  }
  return (
    <Card data-testid="empty-state" className="py-12 px-6 flex flex-col items-center gap-3.5 text-center">
      <span className="size-14 rounded-full bg-fill text-ink-muted grid place-items-center">{icon}</span>
      <p className="text-[17px] font-bold">{title}</p>
      {action}
    </Card>
  );
}
