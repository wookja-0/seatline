import { Card } from "@/components/ui/card";
import { dateTime } from "@/lib/format";
import type { EventDetail } from "@/lib/types";
import { Poster } from "./poster";

export function ShowMiniCard({ e, startsAt }: { e: EventDetail; startsAt?: string }) {
  return (
    <Card className="p-5 flex gap-4 items-center">
      <Poster size="mini" color={e.posterColor} motif={e.posterMotif} titleEn={e.titleEn} />
      <div className="flex flex-col gap-1 min-w-0">
        <b className="text-[17px] font-bold truncate">{e.title}</b>
        {startsAt && <span className="text-sm text-ink-muted num">{dateTime(startsAt)} KST</span>}
        <span className="text-sm text-ink-muted">{e.venue}</span>
      </div>
    </Card>
  );
}
