import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { countdown, dday } from "@/lib/format";
import { gradeCount, seatsShort } from "@/lib/seats";
import { reservationStatus } from "@/lib/status";
import type { Reservation } from "@/lib/types";

function parts(iso: string) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
}

export function ReservationTicketCard({ r, now, onCancel }: { r: Reservation; now: number; onCancel: () => void }) {
  const p = parts(r.startsAt);
  const st = reservationStatus(r.status, r.reason);
  const held = r.status === "HELD";
  const left = Math.max(0, Math.floor((new Date(r.holdExpiresAt).getTime() - now) / 1000));
  const d = dday(r.startsAt, new Date(now).toISOString());
  const soon = d === "D-DAY" || Number(d.slice(2)) <= 7;
  return (
    <article
      data-testid={`my-reservation-${r.id}`}
      className="flex bg-white border border-line rounded-card overflow-hidden"
    >
      <div className="w-[92px] flex-none bg-surface border-r-2 border-dashed border-line flex flex-col items-center justify-center py-4 num">
        <span className="text-[13px] font-bold text-ink-muted">
          {p.year}.{p.month}
        </span>
        <span className="text-4xl font-extrabold tracking-display leading-tight">{p.day.replace(/\D/g, "")}</span>
        <span className="text-[13px] font-bold text-ink-muted">
          {p.weekday} {p.hour}:{p.minute}
        </span>
      </div>
      <div className="flex-1 min-w-0 p-[18px] flex flex-col gap-2">
        <div className="flex justify-between items-center gap-2">
          <Badge tone={st.tone} className="gap-1.5">
            {held && <span aria-hidden="true" className="size-1.5 rounded-full bg-warning-dot" />}
            <span data-testid="reservation-status">{st.label}</span>
          </Badge>
          {held ? (
            <span className="text-[13px] font-bold text-brand-strong num">선점 {countdown(left)} 남음</span>
          ) : (
            <span className={cn("text-[13px] font-bold num", soon ? "text-brand-strong" : "text-ink-muted")}>{d}</span>
          )}
        </div>
        <h3 className="text-lg font-bold truncate">{r.eventTitle}</h3>
        <p className="text-sm text-ink-muted truncate">
          {r.venue} · {gradeCount(r.seats).replace(/ \d+매/g, "")} {seatsShort(r.seats)}
        </p>
        <div className="flex gap-2 pt-1">
          {held ? (
            <>
              <Button size="sm" href={`/checkout/${r.id}`} data-testid={`my-resume-${r.id}`}>
                이어서 결제
              </Button>
              <Button size="sm" variant="outline" onClick={onCancel} data-testid={`my-cancel-${r.id}`}>
                선점 취소
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="dark" href={`/reservations/${r.id}`}>
                티켓 보기
              </Button>
              <Button size="sm" variant="outlineDanger" onClick={onCancel} data-testid={`my-cancel-${r.id}`}>
                취소·환불
              </Button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}
