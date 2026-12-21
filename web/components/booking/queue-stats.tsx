import { count } from "@/lib/format";

export function QueueStats({ ahead, etaSeconds }: { ahead: number; etaSeconds: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 w-full max-w-[420px]">
      <div className="bg-surface rounded-[14px] p-3.5 flex flex-col gap-1">
        <span className="text-[13px] text-ink-muted">내 앞</span>
        <b data-testid="queue-ahead" className="text-xl font-bold num">
          {count(ahead)}명
        </b>
      </div>
      <div className="bg-surface rounded-[14px] p-3.5 flex flex-col gap-1">
        <span className="text-[13px] text-ink-muted">예상 대기</span>
        <b data-testid="queue-eta" className="text-xl font-bold num">
          약 {count(Math.max(1, Math.ceil(etaSeconds)))}초
        </b>
      </div>
    </div>
  );
}
