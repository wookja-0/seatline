import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

type Props = HTMLAttributes<HTMLDivElement> & { elevated?: boolean; hero?: boolean; as?: "div" | "section" | "aside" };

export function Card({ elevated, hero, as: Tag = "div", className, ...rest }: Props) {
  return (
    <Tag
      className={cn(
        "bg-white border border-line",
        hero ? "rounded-hero" : "rounded-card",
        elevated && "shadow-float",
        className,
      )}
      {...rest}
    />
  );
}
