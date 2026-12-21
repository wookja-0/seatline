"use client";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { Step } from "@/components/booking/process-timeline";
import { ReservationInfoCard } from "@/components/booking/reservation-info-card";
import { ResultPanel, type ResultKind } from "@/components/booking/result-panel";
import { Forbidden } from "@/components/Forbidden";
import { PageContainer } from "@/components/layout/page-container";
import { TwoColumn } from "@/components/layout/two-column";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import { guardHref, useHydrated, useSession } from "@/lib/auth";
import { clockKST } from "@/lib/format";
import { setStepper } from "@/lib/stepper";
import type { Payment, Reservation } from "@/lib/types";
import { useCountdown } from "@/lib/use-countdown";

function kindOf(r: Reservation, p?: Payment): ResultKind | "checkout" {
  if (r.status === "CONFIRMED") return "confirmed";
  if (r.status === "CANCELLED")
    return r.reason === "PAYMENT_FAILED" ? "failed" : r.reason === "EXPIRED" ? "expired" : "cancelled";
  return p && (p.status === "CONFIRMING" || p.status === "DONE") ? "pending" : "checkout";
}

export function ReservationPage({ id }: { id: string }) {
  const router = useRouter();
  const session = useSession();
  const hydrated = useHydrated();
  useEffect(() => {
    if (hydrated && !session) router.replace(guardHref());
  }, [hydrated, session, router]);
  const terminal = (r?: Reservation) => r?.status === "CONFIRMED" || r?.status === "CANCELLED";
  const rq = useQuery({
    queryKey: ["reservation", id],
    queryFn: () => api<Reservation>(`/api/reservations/${id}`, { auth: true }),
    refetchInterval: (q) => (terminal(q.state.data) ? false : 1000),
    enabled: !!session,
  });
  const pq = useQuery({
    queryKey: ["payments", id],
    queryFn: () => api<{ items: Payment[] }>(`/api/payments?reservationId=${id}`, { auth: true }),
    refetchInterval: terminal(rq.data) ? false : 1000,
    enabled: !!session,
  });
  const r = rq.data;
  const latest = pq.data?.items[0];
  const kind = r ? kindOf(r, latest) : undefined;
  const seconds = useCountdown(r?.holdExpiresAt);

  useEffect(() => {
    if (kind === "checkout" && pq.data) router.replace(`/checkout/${id}`);
    const s =
      kind === "confirmed"
        ? { completed: true }
        : kind === "failed"
          ? { current: 3 as const, failure: { step: 3, label: "결제 실패" } }
          : kind === "expired"
            ? { current: 3 as const, failure: { step: 3, label: "시간 초과" } }
            : kind === "cancelled"
              ? { hidden: true }
              : { current: 3 as const };
    setStepper(s);
    return () => setStepper(null);
  }, [kind, id, router, pq.data]);

  if (rq.error instanceof ApiError && rq.error.status === 403) return <Forbidden />;
  if (rq.error instanceof ApiError && (rq.error.status === 404 || rq.error.status === 400)) {
    return (
      <PageContainer className="pt-0">
        <ErrorState kind={404} />
      </PageContainer>
    );
  }
  if (!session) return null;
  if (!r || !kind || kind === "checkout") {
    return (
      <PageContainer width="checkout" className="pt-10">
        <Skeleton className="h-[360px] rounded-hero" />
      </PageContainer>
    );
  }
  const steps: Step[] = [
    { title: "좌석 선점", state: "done", at: clockKST(r.heldAt) },
    {
      title: "결제창에서 승인",
      state: latest?.authorizedAt ? "done" : "active",
      at: latest?.authorizedAt ? clockKST(latest.authorizedAt) : undefined,
    },
    {
      title: "PG 최종 승인",
      state: latest?.status === "DONE" ? "done" : latest?.authorizedAt ? "active" : "todo",
      at: latest?.confirmedAt ? clockKST(latest.confirmedAt) : undefined,
    },
    { title: "예매 확정", state: "todo" },
  ];
  return (
    <PageContainer width="checkout" className="pt-10">
      <TwoColumn
        mainBasis="520px"
        asideBasis="348px"
        asideLabel="예매 정보"
        main={<ResultPanel kind={kind} r={r} steps={steps} seconds={seconds} />}
        aside={<ReservationInfoCard r={r} method={latest?.method} />}
      />
    </PageContainer>
  );
}
