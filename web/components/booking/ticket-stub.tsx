import { shortDateTime } from "@/lib/format";
import { gradeCount, seatsShort } from "@/lib/seats";
import type { Reservation } from "@/lib/types";
import { Barcode } from "./barcode";

export function TicketStub({ r }: { r: Reservation }) {
  const info: [string, string][] = [
    ["일시", shortDateTime(r.startsAt)],
    ["장소", r.venue],
    ["좌석", seatsShort(r.seats)],
    ["등급", gradeCount(r.seats)],
  ];
  return (
    <div className="flex flex-wrap rounded-hero border border-line bg-white overflow-hidden shadow-ticket">
      <div className="flex-[1_1_376px] bg-navy text-white p-7 relative overflow-hidden flex flex-col gap-4">
        <span
          aria-hidden="true"
          className="absolute -right-20 -top-20 size-[240px] rounded-full border border-white/18"
        />
        <span className="text-xs font-bold tracking-[0.2em] opacity-80">SEATLINE TICKET</span>
        <h2 className="text-[28px] font-bold tracking-title">{r.eventTitle}</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          {info.map(([k, v]) => (
            <div key={k} className="flex flex-col gap-1">
              <dt className="text-sm opacity-75">{k}</dt>
              <dd className="text-base font-bold num">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div aria-hidden="true" className="border-l-2 border-dashed border-line-strong my-[18px]" />
      <div className="flex-[1_1_276px] p-7 flex flex-col items-center justify-center gap-3">
        <Barcode value={r.code} />
        <span className="text-[13px] text-ink-muted">입장 코드</span>
        <b data-testid="ticket-code" className="text-lg font-bold tracking-[0.08em] num">
          {r.code}
        </b>
      </div>
    </div>
  );
}
