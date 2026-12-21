import { Card } from "@/components/ui/card";
import { dateTime, won } from "@/lib/format";
import { gradeCount, seatsLong } from "@/lib/seats";
import { METHOD_LABEL } from "@/lib/status";
import type { Reservation } from "@/lib/types";

export function ReservationInfoCard({ r, method }: { r: Reservation; method?: string }) {
  const rows: [string, string][] = [
    ["예매번호", r.code],
    ["공연", r.eventTitle],
    ["일시", `${dateTime(r.startsAt)} KST`],
    ["좌석", seatsLong(r.seats)],
    ["결제수단", method ? METHOD_LABEL[method] : "—"],
  ];
  return (
    <Card className="p-6 flex flex-col gap-4">
      <h2 className="text-[17px] font-extrabold">예매 정보</h2>
      <dl className="grid grid-cols-[72px_1fr] gap-3 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-muted">{k}</dt>
            <dd className={k === "예매번호" ? "font-semibold tracking-[0.08em] num" : "font-semibold num"}>{v}</dd>
          </div>
        ))}
      </dl>
      <hr className="border-line" />
      <div className="flex justify-between text-sm text-ink-muted num">
        <span>{gradeCount(r.seats).replace(/ (\d+)매/g, " × $1")}</span>
        <span>{won(r.amount)}</span>
      </div>
      <div className="flex justify-between items-baseline">
        <span className="text-[15px] font-bold">결제 금액</span>
        <b className="text-2xl font-extrabold tracking-title num">{won(r.amount)}</b>
      </div>
    </Card>
  );
}
