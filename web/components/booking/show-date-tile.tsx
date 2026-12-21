import { cn } from "@/lib/cn";
import type { ShowSummary } from "@/lib/types";

function kst(iso: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return p;
}

export function ShowDateTile({
  show,
  selected,
  onSelect,
}: {
  show: ShowSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const p = kst(show.startsAt);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={show.soldOut || undefined}
      disabled={show.soldOut}
      onClick={onSelect}
      data-testid={`show-${show.id}`}
      className={cn(
        "flex flex-col items-start gap-0.5 rounded-btn-lg px-4 py-3.5 border text-left transition-colors",
        selected ? "bg-ink text-white border-ink" : "bg-white border-line-strong hover:bg-fill",
        show.soldOut && "opacity-50 cursor-not-allowed",
      )}
    >
      <span className="text-xs font-bold opacity-75">
        {p.year}년 {p.month}월
      </span>
      <span className="text-[28px] font-extrabold leading-[1.1] num">
        {p.day}
        <span className="text-[15px] font-bold"> {p.weekday}</span>
      </span>
      <span className="text-sm font-semibold num">
        {p.hour}:{p.minute} KST
      </span>
      {show.soldOut && <span className="text-xs font-bold text-ink-muted">매진</span>}
    </button>
  );
}
