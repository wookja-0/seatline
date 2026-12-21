import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function TwoColumn({
  main,
  aside,
  mainBasis = "520px",
  asideBasis = "320px",
  gap = "gap-6",
  asideLabel,
}: {
  main: ReactNode;
  aside: ReactNode;
  mainBasis?: string;
  asideBasis?: string;
  gap?: string;
  asideLabel?: string;
}) {
  return (
    <div className={cn("flex flex-wrap content-start items-start", gap)}>
      <div className="min-w-0" style={{ flex: `999 1 ${mainBasis}` }}>
        {main}
      </div>
      <aside aria-label={asideLabel} className="min-w-0" style={{ flex: `1 1 ${asideBasis}` }}>
        {aside}
      </aside>
    </div>
  );
}
