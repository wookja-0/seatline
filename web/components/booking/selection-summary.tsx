import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconButton } from "@/components/ui/icon-button";
import { XIcon } from "@/components/ui/icons";
import { TimerBox } from "@/components/ui/timer-box";
import { cn } from "@/lib/cn";
import { won } from "@/lib/format";
import { gradeSwatch, type Grade } from "@/lib/status";

export interface PickedSeat {
  seatId: string;
  zone: string;
  row: string;
  no: number;
  grade: Grade;
  price: number;
}

export const MAX_SEATS = 4;

export function zoneLabel(zone: string) {
  return zone === "2F" ? "2층" : `1층 ${zone}구역`;
}

export function SelectionSummary({
  picked,
  limitHit,
  admissionSeconds,
  onRemove,
  onHold,
  holding,
  error,
}: {
  picked: PickedSeat[];
  limitHit: boolean;
  admissionSeconds?: number;
  onRemove: (seatId: string) => void;
  onHold: () => void;
  holding: boolean;
  error?: string;
}) {
  const total = picked.reduce((n, p) => n + p.price, 0);
  return (
    <Card elevated className="p-6 flex flex-col gap-[18px]" data-testid="seat-summary">
      {admissionSeconds !== undefined && (
        <TimerBox label="입장 유효 시간" seconds={admissionSeconds} testId="admission-timer" />
      )}
      <div className="flex justify-between items-baseline">
        <h2 className="text-lg font-extrabold">선택한 좌석</h2>
        <span className="text-sm text-ink-muted num">
          <b className="text-ink">{picked.length}</b> / {MAX_SEATS}매
        </span>
      </div>
      {picked.length === 0 ? (
        <p className="bg-surface rounded-btn py-7 text-center text-sm text-ink-muted">배치도에서 좌석을 골라 주세요</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {picked.map((p) => (
            <li
              key={p.seatId}
              className="border border-line rounded-btn pl-3.5 pr-2 py-2.5 flex items-center gap-3"
              data-testid={`picked-${p.zone}-${p.row}-${p.no}`}
            >
              <span
                aria-hidden="true"
                className={cn("size-3 rounded-[4px] border-[1.5px] flex-none", gradeSwatch[p.grade])}
              />
              <div className="flex-1 flex flex-col">
                <b className="text-[15px]">
                  {zoneLabel(p.zone)} {p.row}열 {p.no}번
                </b>
                <span className="text-[13px] text-ink-muted num">
                  {p.grade}석 · {won(p.price)}
                </span>
              </div>
              <IconButton aria-label={`${p.row}열 ${p.no}번 선택 취소`} onClick={() => onRemove(p.seatId)}>
                <XIcon size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {limitHit && (
        <p role="status" className="text-[13px] font-semibold text-brand-strong">
          1인 최대 4매까지 고를 수 있어요.
        </p>
      )}
      <div className="border-t border-line pt-4 flex justify-between items-baseline">
        <span className="text-[15px] text-ink-muted">총 결제 금액</span>
        <b className="text-[26px] font-extrabold tracking-title num">{won(total)}</b>
      </div>
      {error && (
        <p role="alert" className="text-[13px] font-semibold text-brand-strong">
          {error}
        </p>
      )}
      <Button
        size="lg"
        onClick={onHold}
        disabled={picked.length === 0}
        loading={holding}
        data-testid="seats-hold"
        className="w-full"
      >
        {picked.length === 0 ? "좌석을 선택해 주세요" : "좌석 선점하고 결제하기"}
      </Button>
      <p className="text-[13px] text-ink-muted leading-relaxed">
        결제로 넘어가면 좌석이 <b className="text-ink">5분</b> 동안 선점돼요. 그 안에 결제가 끝나지 않으면 자동으로
        풀려요.
      </p>
    </Card>
  );
}
