"use client";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { won } from "@/lib/format";
import { seatsShort } from "@/lib/seats";
import type { Reservation } from "@/lib/types";

// 취소 확인 대화상자. Esc·오버레이 클릭은 돌아가기와 같다.
export function CancelConfirmDialog({
  r,
  busy,
  onConfirm,
  onClose,
}: {
  r: Reservation;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const confirmed = r.status === "CONFIRMED";
  useEffect(() => {
    back.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const what = `${r.eventTitle} · ${seatsShort(r.seats)}.`;
  return (
    <div className="fixed inset-0 z-40 bg-ink/50 grid place-items-center p-4" onClick={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cancel-title"
        aria-describedby="cancel-body"
        data-testid="cancel-dialog"
        onClick={(e) => e.stopPropagation()}
        className="w-[420px] max-w-[calc(100vw-32px)] bg-white rounded-hero p-6 shadow-modal flex flex-col gap-3.5"
      >
        <h2 id="cancel-title" className="text-xl font-extrabold tracking-title">
          {confirmed ? "예매를 취소할까요?" : "선점을 취소할까요?"}
        </h2>
        <p id="cancel-body" className="text-[15px] text-ink-muted leading-relaxed">
          {confirmed
            ? `${what} 취소하면 좌석이 바로 다시 열리고 결제 금액 ${won(r.amount)}은 결제 수단으로 환불돼요.`
            : `${what} 좌석이 바로 다시 열려요. 청구된 금액은 없어요.`}
        </p>
        <div className="grid grid-cols-2 gap-2.5 pt-1.5">
          <Button ref={back} variant="outline" onClick={onClose} data-testid="cancel-dialog-back">
            돌아가기
          </Button>
          <Button
            variant={confirmed ? "primary" : "dark"}
            loading={busy}
            onClick={onConfirm}
            data-testid="cancel-dialog-confirm"
          >
            {confirmed ? "취소하고 환불받기" : "선점 취소"}
          </Button>
        </div>
      </div>
    </div>
  );
}
