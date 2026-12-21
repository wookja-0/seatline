import { cn } from "@/lib/cn";

// 16 버튼 · 32 일반 · 48 결제 처리 화면(reference Processing: 48×48, 테두리 4px, 트랙 fill)
export function Spinner({ size = 16, className }: { size?: 16 | 32 | 48; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block rounded-full animate-spin",
        size === 16 && "size-4 border-2 border-line-strong border-t-ink-muted",
        size === 32 && "size-8 border-[3px] border-line border-t-brand",
        size === 48 && "size-12 border-4 border-fill border-t-brand",
        className,
      )}
    />
  );
}
