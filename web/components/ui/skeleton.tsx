import { cn } from "@/lib/cn";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div data-testid="skeleton" aria-hidden="true" className={cn("bg-fill rounded-md animate-pulse", className)} />
  );
}

export function ShowCardSkeleton() {
  return (
    <div className="flex flex-col gap-3.5">
      <Skeleton className="aspect-[3/4] rounded-tile" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3 w-[60%]" />
        <Skeleton className="h-4 w-[85%]" />
        <Skeleton className="h-3 w-[45%]" />
      </div>
    </div>
  );
}
