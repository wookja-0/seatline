"use client";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AgreementBox } from "@/components/booking/agreement-box";
import { OrderSummary } from "@/components/booking/order-summary";
import { PaymentMethodPicker, type Method } from "@/components/booking/payment-method-picker";
import { ReturnAlert } from "@/components/booking/return-alert";
import { Forbidden } from "@/components/Forbidden";
import { PageContainer } from "@/components/layout/page-container";
import { TwoColumn } from "@/components/layout/two-column";
import { ErrorState } from "@/components/ui/error-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import { useMinRemaining } from "@/lib/app-version";
import { guardHref, useHydrated, useSession } from "@/lib/auth";
import { toast } from "@/lib/toast";
import type { Reservation } from "@/lib/types";
import { useCountdown } from "@/lib/use-countdown";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function CheckoutPage({ id }: { id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const session = useSession();
  const hydrated = useHydrated();
  const [method, setMethod] = useState<Method>("card");
  const [agreed, setAgreed] = useState(false);
  const [paying, setPaying] = useState(false);
  const [expired, setExpired] = useState(false);
  const failed = params.get("failed");
  const minRemaining = useMinRemaining();

  useEffect(() => {
    if (hydrated && !session) router.replace(guardHref());
  }, [hydrated, session, router]);
  const q = useQuery({
    queryKey: ["reservation", id],
    queryFn: () => api<Reservation>(`/api/reservations/${id}`, { auth: true }),
    refetchInterval: 1000,
    enabled: !!session,
  });
  const r = q.data;
  const seconds = useCountdown(r?.holdExpiresAt);
  useEffect(() => {
    if (r && r.status !== "HELD") router.replace(`/reservations/${id}`);
  }, [r, id, router]);

  if (q.error instanceof ApiError && q.error.status === 403) return <Forbidden />;
  if (q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 400)) {
    return (
      <PageContainer className="pt-0">
        <ErrorState kind={404} />
      </PageContainer>
    );
  }
  if (!session) return null;

  const pay = async () => {
    setPaying(true);
    try {
      for (let i = 0; ; i++) {
        try {
          const p = await api<{ checkoutUrl: string }>("/api/payments", {
            method: "POST",
            auth: true,
            body: { reservationId: id, method },
          });
          window.location.assign(p.checkoutUrl);
          return;
        } catch (e) {
          if (!(e instanceof ApiError)) throw e;
          if (e.code === "RESERVATION_NOT_READY" && i < 5) {
            await sleep((e.retryAfter ?? 1) * 1000); // 화면 표시 없이 재시도
            continue;
          }
          if (e.code === "PAYMENT_IN_PROGRESS" && typeof e.details.checkoutUrl === "string") {
            window.location.assign(e.details.checkoutUrl);
            return;
          }
          if (e.code === "HOLD_EXPIRED") setExpired(true);
          else if (e.code === "HOLD_TOO_SHORT") toast("선점 시간이 얼마 남지 않아 결제를 시작할 수 없어요");
          else if (e.status !== 401) toast("잠시 문제가 생겼어요. 다시 시도해 주세요.");
          break;
        }
      }
    } finally {
      setPaying(false);
    }
  };

  return (
    <PageContainer width="checkout" className="pt-9">
      <TwoColumn
        mainBasis="520px"
        asideLabel="주문 요약"
        main={
          <section className="flex flex-col gap-5">
            <h1 className="text-[clamp(24px,6vw,28px)] font-extrabold tracking-title">결제 수단을 골라 주세요</h1>
            {expired ? (
              <InlineAlert tone="error" title="선점 시간이 지나 결제할 수 없어요" data-testid="checkout-alert">
                청구된 금액은 없어요. 좌석을 다시 골라 주세요.
              </InlineAlert>
            ) : (
              failed && <ReturnAlert code={failed} remaining={Math.max(0, 3 - (r?.paymentFailures ?? 0))} />
            )}
            <PaymentMethodPicker value={method} onChange={setMethod} />
            <AgreementBox checked={agreed} onChange={setAgreed} />
          </section>
        }
        aside={
          r ? (
            <OrderSummary
              r={r}
              seconds={seconds}
              agreed={agreed}
              tooShort={seconds < minRemaining}
              paying={paying}
              onPay={pay}
            />
          ) : (
            <Skeleton className="h-[480px] rounded-card" />
          )
        }
      />
    </PageContainer>
  );
}
