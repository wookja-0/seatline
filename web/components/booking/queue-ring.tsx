import { count } from "@/lib/format";

export function QueueRing({ rank, pct }: { rank: number; pct: number }) {
  const p = Math.max(0, Math.min(100, pct));
  return (
    <div
      role="progressbar"
      aria-label="대기 진행률"
      aria-valuenow={Math.round(p)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="size-[228px] rounded-full grid place-items-center transition-[background] duration-500"
      style={{ background: `conic-gradient(var(--color-brand) ${p}%, var(--color-fill) 0)` }}
    >
      <div className="size-[196px] rounded-full bg-white flex flex-col items-center justify-center">
        <span className="text-sm font-semibold text-ink-muted">내 순번</span>
        <b data-testid="queue-rank" className="text-[52px] font-extrabold tracking-display leading-tight num">
          {count(rank)}
        </b>
      </div>
    </div>
  );
}
