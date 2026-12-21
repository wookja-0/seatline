"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ProcessingState } from "@/components/booking/processing-state";
import { ApiError, api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { Payment } from "@/lib/types";

// mock-pg가 돌려보낸 successUrl·failUrl. 결과를 기록한 뒤 replace(뒤로 가기로 다시 요청하지 않게).
// 새로고침으로 다시 들어와도 같은 요청이다(paymentId 기준 멱등, R3).
export function PaymentReturnPage({ kind }: { kind: "success" | "fail" }) {
  const router = useRouter();
  const params = useSearchParams();
  const started = useRef(false);
  const [rid, setRid] = useState<string>();
  const paymentId = params.get("paymentId") ?? "";

  useEffect(() => {
    if (kind !== "success" || !paymentId) return;
    const t = setTimeout(async () => {
      try {
        setRid((await api<Payment>(`/api/payments/${paymentId}`, { auth: true })).reservationId);
      } catch {
        /* 무시 */
      }
    }, 9_000);
    return () => clearTimeout(t);
  }, [kind, paymentId]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const reservationOf = async () => (await api<Payment>(`/api/payments/${paymentId}`, { auth: true })).reservationId;
    (async () => {
      try {
        if (kind === "success") {
          const r = await api<{ reservationId: string }>("/api/payments/confirm", {
            method: "POST",
            auth: true,
            body: { paymentId, pgToken: params.get("pgToken") ?? "", amount: Number(params.get("amount")) },
          });
          setRid(r.reservationId);
          router.replace(`/reservations/${r.reservationId}`);
        } else {
          const code = params.get("code") ?? "USER_CANCELED";
          const r = await api<{ reservationId: string }>(`/api/payments/${paymentId}/fail`, {
            method: "POST",
            auth: true,
            body: { code },
          });
          router.replace(`/checkout/${r.reservationId}?failed=${encodeURIComponent(code)}`);
        }
      } catch (e) {
        if (!(e instanceof ApiError) || e.status === 401) {
          if (!(e instanceof ApiError)) throw e;
          return;
        }
        let reservationId: string | undefined;
        try {
          reservationId = await reservationOf();
        } catch {
          /* 결제를 못 찾으면 내 예매로 */
        }
        if (!reservationId) {
          toast("잠시 문제가 생겼어요. 다시 시도해 주세요.");
          router.replace("/me/reservations");
        } else if (e.code === "HOLD_EXPIRED") {
          router.replace(`/reservations/${reservationId}`); // 결과 화면의 만료 상태(청구 없음)
        } else {
          router.replace(`/checkout/${reservationId}?failed=${encodeURIComponent(e.code)}`);
        }
      }
    })();
  }, [kind, paymentId, params, router]);

  return kind === "success" ? (
    <ProcessingState
      title="결제 승인을 확인하고 있어요"
      body="결제창에서 승인한 결제를 최종 확인하는 중이에요. 잠시만 기다려 주세요."
      resultHref={rid ? `/reservations/${rid}` : undefined}
    />
  ) : (
    <ProcessingState title="결제 결과를 정리하고 있어요" body="결제 수단 화면으로 돌아가요." />
  );
}
