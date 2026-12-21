import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TimerBox } from "@/components/ui/timer-box";
import { dateTime, won } from "@/lib/format";
import { zoneName } from "@/lib/seats";
import type { Reservation } from "@/lib/types";

export function OrderSummary({
  r,
  seconds,
  agreed,
  tooShort,
  paying,
  onPay,
}: {
  r: Reservation;
  seconds: number;
  agreed: boolean;
  tooShort: boolean;
  paying: boolean;
  onPay: () => void;
}) {
  return (
    <Card elevated className="p-6 flex flex-col gap-[18px]">
      <TimerBox label="좌석 선점 남은 시간" seconds={seconds} testId="hold-timer" />
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-bold">{r.eventTitle}</h2>
        <span className="text-sm text-ink-muted num">
          {dateTime(r.startsAt)} KST · {r.venue}
        </span>
      </div>
      <ul className="flex flex-col gap-2 text-sm">
        {r.seats.map((s) => (
          <li key={s.seatId} className="flex justify-between num">
            <span>
              {zoneName(s.zone)} {s.row}열 {s.no}번 <span className="text-ink-muted">{s.grade}석</span>
            </span>
            <span>{won(s.price)}</span>
          </li>
        ))}
      </ul>
      <div className="border-t border-line pt-4 flex justify-between items-baseline">
        <span className="text-[15px] font-bold">결제 금액</span>
        <b className="text-[26px] font-extrabold tracking-title num">{won(r.amount)}</b>
      </div>
      <Button
        size="lg"
        className="w-full"
        disabled={!agreed || tooShort}
        loading={paying}
        onClick={onPay}
        data-testid="checkout-pay"
      >
        {agreed ? `${won(r.amount)} 결제하기` : "결제 동의가 필요해요"}
      </Button>
      {tooShort && (
        <p role="status" className="text-[13px] font-semibold text-brand-strong text-center">
          선점 시간이 얼마 남지 않아 결제를 시작할 수 없어요
        </p>
      )}
      <p className="text-[13px] text-ink-muted leading-relaxed">
        결제하기를 누르면 결제창으로 이동해요. 결제창을 닫아도 선점 시간 안에는 내 예매에서 이어서 결제할 수 있어요.
      </p>
      <Link
        href={`/shows/${r.showId}/seats?event=${r.eventId}`}
        className="text-sm font-bold text-ink-muted text-center py-2 hover:text-ink"
        data-testid="checkout-reselect"
      >
        좌석 다시 고르기
      </Link>
    </Card>
  );
}
