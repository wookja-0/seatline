import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

const W = { wide: "max-w-[1200px]", flow: "max-w-[1000px]", checkout: "max-w-[1040px]" };

export function PageContainer({
  width = "wide",
  className,
  ...rest
}: HTMLAttributes<HTMLElement> & { width?: keyof typeof W }) {
  return (
    <main
      className={cn("flex-1 w-full mx-auto px-6 pt-8 pb-[72px] flex flex-col gap-8", W[width], className)}
      {...rest}
    />
  );
}
