// 페이지 껍데기: 헤더 + main + 푸터. 루트는 min-h-dvh flex-col, 푸터는 항상 바닥.
import type { ReactNode } from "react";
import { AppFooter } from "./app-footer";
import { AppHeader } from "./app-header";

export function Shell({
  children,
  variant = "browse",
  search,
  step,
}: {
  children: ReactNode;
  variant?: "browse" | "flow";
  search?: boolean;
  step?: 1 | 2 | 3 | 4;
}) {
  return (
    <div className="min-h-dvh flex flex-col">
      <AppHeader variant={variant} search={search} step={step} />
      {children}
      <AppFooter tagline={variant === "browse"} />
    </div>
  );
}
