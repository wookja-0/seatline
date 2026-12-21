"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CancelConfirmDialog } from "@/components/booking/cancel-confirm-dialog";
import { ReservationTicketCard } from "@/components/booking/reservation-ticket-card";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { TicketIcon } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import { guardHref, useHydrated, useSession } from "@/lib/auth";
import { dateTime, won } from "@/lib/format";
import { seatsShort } from "@/lib/seats";
import { reservationStatus } from "@/lib/status";
import { toast } from "@/lib/toast";
import type { Reservation } from "@/lib/types";
import { useNow } from "@/lib/use-countdown";

function HistoryTable({ rows, testId }: { rows: Reservation[]; testId: string }) {
  return (
    <div data-testid={testId}>
      <DataTable
        head={
          <tr>
            <th scope="col">예매번호</th>
            <th scope="col">공연</th>
            <th scope="col">일시 (KST)</th>
            <th scope="col">좌석</th>
            <th scope="col" className="!text-right">
              금액
            </th>
            <th scope="col">상태</th>
          </tr>
        }
      >
        {rows.map((r) => {
          const st = reservationStatus(r.status, r.reason);
          return (
            <tr key={r.id} data-testid={`my-history-${r.id}`}>
              <td className="num text-ink-muted tracking-[0.04em]">{r.code}</td>
              <th scope="row" className="!font-bold">
                {r.eventTitle}
              </th>
              <td className="num whitespace-nowrap">{dateTime(r.startsAt)}</td>
              <td>{seatsShort(r.seats)}</td>
              <td className="num text-right">{won(r.amount)}</td>
              <td>
                <div className="flex flex-col items-start gap-1">
                  <Badge tone={st.tone}>
                    <span data-testid="reservation-status">{st.label}</span>
                  </Badge>
                  {st.sub && <span className="text-xs text-ink-muted">{st.sub}</span>}
                </div>
              </td>
            </tr>
          );
        })}
      </DataTable>
    </div>
  );
}

export function MyReservationsPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const session = useSession();
  const hydrated = useHydrated();
  const now = useNow();
  const [target, setTarget] = useState<Reservation | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (hydrated && !session) router.replace(guardHref("/me/reservations"));
  }, [hydrated, session, router]);
  const q = useQuery({
    queryKey: ["my-reservations"],
    queryFn: () => api<{ items: Reservation[] }>("/api/reservations", { auth: true }),
    refetchInterval: 5000,
    enabled: !!session,
  });
  if (!session) return null;

  const items = q.data?.items ?? [];
  const live = (r: Reservation) => r.status === "HELD" && new Date(r.holdExpiresAt).getTime() > now;
  const future = (r: Reservation) => new Date(r.startsAt).getTime() > now;
  const upcoming = items
    .filter((r) => live(r) || (r.status === "CONFIRMED" && future(r)))
    .sort(
      (a, b) => (a.status === "HELD" ? 0 : 1) - (b.status === "HELD" ? 0 : 1) || a.startsAt.localeCompare(b.startsAt),
    );
  const past = items.filter((r) => r.status === "CONFIRMED" && !future(r));
  const history = items.filter((r) => r.status === "CANCELLED");
  const held = upcoming.filter((r) => r.status === "HELD").length;

  const cancel = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api<Reservation>(`/api/reservations/${target.id}`, { method: "DELETE", auth: true });
      toast(
        target.status === "CONFIRMED"
          ? "예매를 취소했어요. 환불이 끝나면 메일로 알려드려요."
          : "선점을 취소했어요. 청구된 금액은 없어요.",
        "success",
      );
      setTarget(null);
      await qc.invalidateQueries({ queryKey: ["my-reservations"] });
    } catch (e) {
      if (e instanceof ApiError && e.code === "NOT_CANCELLABLE")
        toast("지금은 취소할 수 없어요. 결제 확인이 끝난 뒤 다시 시도해 주세요.");
      else if (!(e instanceof ApiError) || e.status !== 401) toast("잠시 문제가 생겼어요. 다시 시도해 주세요.");
      setTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageContainer>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[32px] font-extrabold tracking-display">내 예매</h1>
        <p className="text-[15px] text-ink-muted">
          관람 예정 <b className="text-ink num">{upcoming.length - held}건</b> · 결제 대기{" "}
          <b className="text-ink num">{held}건</b>
        </p>
      </div>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-extrabold tracking-title">관람 예정</h2>
        {q.isLoading ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-4">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-[172px] rounded-card" />
            ))}
          </div>
        ) : upcoming.length === 0 ? (
          <EmptyState
            title="예정된 공연이 없어요"
            icon={<TicketIcon />}
            action={
              <Button variant="outline" size="sm" href="/">
                공연 둘러보기
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-4">
            {upcoming.map((r) => (
              <ReservationTicketCard key={r.id} r={r} now={now} onCancel={() => setTarget(r)} />
            ))}
          </div>
        )}
      </section>

      {past.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-extrabold tracking-title">지난 공연</h2>
          <HistoryTable rows={past} testId="my-past-table" />
        </section>
      )}

      {history.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-extrabold tracking-title">취소·만료 내역</h2>
          <HistoryTable rows={history} testId="my-history-table" />
          <p className="text-sm text-ink-muted">
            확정된 예매를 취소하면 좌석이 바로 다시 열리고 결제 금액은 환불돼요. 결제 대기 중인 예매는 선점 취소하면
            바로 좌석이 풀리고, 청구된 금액은 없어요.
          </p>
        </section>
      )}

      {target && (
        <CancelConfirmDialog r={target} busy={busy} onConfirm={cancel} onClose={() => !busy && setTarget(null)} />
      )}
    </PageContainer>
  );
}
