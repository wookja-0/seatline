import Link from "next/link";
import { dateRange, won } from "@/lib/format";
import { eventStatus } from "@/lib/status";
import type { EventItem } from "@/lib/types";
import { Poster, PosterBadge } from "./poster";

export function ShowCard({ e }: { e: EventItem }) {
  const st = eventStatus(e.status, e.openAt);
  return (
    <Link href={`/events/${e.id}`} data-testid={`show-card-${e.id}`} className="flex flex-col gap-3.5 group">
      <Poster
        color={e.posterColor}
        motif={e.posterMotif}
        titleEn={e.titleEn}
        soldOut={e.status === "SOLDOUT"}
        badge={<PosterBadge status={e.status} label={st.label} />}
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold text-ink-muted">
          {e.genre} · {e.venue}
        </span>
        <span className="text-[clamp(16px,3.6vw,18px)] font-bold tracking-[-0.02em] break-keep group-hover:text-brand">
          {e.title}
        </span>
        <span className="text-sm text-ink-muted num">
          {dateRange(`${e.startDate}T00:00:00+09:00`, `${e.endDate}T00:00:00+09:00`)}
        </span>
        <span className="text-base font-bold num">{won(e.priceFrom)}~</span>
      </div>
    </Link>
  );
}
