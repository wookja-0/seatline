"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SeatLegend } from "@/components/booking/seat-legend";
import { SeatMap } from "@/components/booking/seat-map";
import { MAX_SEATS, SelectionSummary, type PickedSeat } from "@/components/booking/selection-summary";
import { ZonePicker } from "@/components/booking/zone-picker";
import { PageContainer } from "@/components/layout/page-container";
import { TwoColumn } from "@/components/layout/two-column";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { clearAdmission, getAdmission, type Admission } from "@/lib/admission";
import { ApiError, api } from "@/lib/api";
import { guardHref, useHydrated, useSession } from "@/lib/auth";
import { dateTime } from "@/lib/format";
import type { Grade } from "@/lib/status";
import { toast } from "@/lib/toast";
import { useCountdown } from "@/lib/use-countdown";
import type { EventDetail, EventItem, Reservation, SeatMapData } from "@/lib/types";

// 회차 → 공연. URL ?event= 가 없으면 목록에서 찾는다.
async function findEvent(showId: string, eventId: string | null): Promise<EventDetail | null> {
  if (eventId) return api<EventDetail>(`/api/events/${eventId}`);
  const list = await api<{ items: EventItem[] }>("/api/events");
  for (const e of list.items) {
    const d = await api<EventDetail>(`/api/events/${e.id}`);
    if (d.shows.some((s) => s.id === showId)) return d;
  }
  return null;
}

const zoneWord = (z: string) => (z === "2F" ? "2층" : `${z}구역`);

export function SeatsPage({ showId }: { showId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const session = useSession();
  const hydrated = useHydrated();
  const [zone, setZone] = useState("A");
  const [picked, setPicked] = useState<Map<string, PickedSeat>>(new Map());
  const [limitHit, setLimitHit] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);

  const queueHref = `/shows/${showId}/queue${params.get("event") ? `?event=${params.get("event")}` : ""}`;
  // 입장 토큰은 sessionStorage(하이드레이션 뒤에만 읽는다)
  const admission: Admission | null | undefined = hydrated ? getAdmission(showId) : undefined;
  useEffect(() => {
    if (hydrated && !session) router.replace(guardHref());
    else if (hydrated && !admission) router.replace(queueHref); // 입장 토큰 없이 직접 접근 → 대기열(S14)
  }, [hydrated, session, admission, router, queueHref]);
  const admissionLeft = useCountdown(admission?.expiresAt);
  useEffect(() => {
    if (admission && admissionLeft <= 0) {
      clearAdmission(showId);
      router.replace(queueHref);
    }
  }, [admission, admissionLeft, showId, router, queueHref]);

  const event = useQuery({
    queryKey: ["event-of-show", showId],
    queryFn: () => findEvent(showId, params.get("event")),
    enabled: !!session,
  });
  const seats = useQuery({
    queryKey: ["seats", showId, zone],
    queryFn: () => api<SeatMapData>(`/api/shows/${showId}/seats?zone=${zone}`),
    refetchInterval: 3000,
    enabled: !!session,
  });

  const prices = useMemo(
    () => Object.fromEntries((event.data?.grades ?? []).map((g) => [g.grade, g.price])) as Record<Grade, number>,
    [event.data],
  );
  const show = event.data?.shows.find((s) => s.id === showId);

  if (seats.error instanceof ApiError && (seats.error.status === 404 || seats.error.status === 400)) {
    return (
      <PageContainer className="pt-0">
        <ErrorState kind={404} />
      </PageContainer>
    );
  }
  if (seats.error && !(seats.error instanceof ApiError && seats.error.status < 500)) throw seats.error;
  if (!session || !admission) return null;

  const toggle = (seatId: string) => {
    const next = new Map(picked);
    if (next.has(seatId)) {
      next.delete(seatId);
      setLimitHit(false);
    } else {
      if (next.size >= MAX_SEATS) {
        setLimitHit(true);
        return;
      }
      const row = seats.data?.rows.find((r) => r.seats.some((s) => s.seatId === seatId));
      const s = row?.seats.find((x) => x.seatId === seatId);
      if (!row || !s) return;
      next.set(seatId, {
        seatId,
        zone,
        row: row.name,
        no: s.no,
        grade: row.grade as Grade,
        price: prices[row.grade as Grade] ?? 0,
      });
    }
    setPicked(next);
  };

  // 선점 성공 → 결제 수단 화면
  const onReserved = (r: Reservation) => router.push(`/checkout/${r.id}`);

  const hold = async () => {
    setHolding(true);
    setConflict(null);
    try {
      const r = await api<Reservation>("/api/reservations", {
        method: "POST",
        auth: true,
        body: { showId, seatIds: [...picked.keys()] },
        headers: { "X-Admission-Token": admission.token },
      });
      onReserved(r);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === "ADMISSION_EXPIRED") {
        clearAdmission(showId);
        router.replace(queueHref);
      } else if (e.code === "SEAT_NOT_AVAILABLE") {
        const ids = (e.details.seatIds as string[] | undefined) ?? [];
        const lost = ids.map((id) => picked.get(id)).filter(Boolean) as PickedSeat[];
        const first = lost[0];
        if (first)
          setConflict(
            `${zoneWord(first.zone)} ${first.row}열 ${first.no}번은 방금 다른 분이 선택했어요. 좌석 현황을 새로 불러왔어요.`,
          );
        const next = new Map(picked);
        ids.forEach((id) => next.delete(id));
        setPicked(next);
        qc.invalidateQueries({ queryKey: ["seats", showId] });
      } else if (e.code === "ACTIVE_HOLD_EXISTS") {
        toast("이미 선점한 좌석이 있어요");
        if (typeof e.details.reservationId === "string") router.push(`/checkout/${e.details.reservationId}`);
      } else if (e.code === "TOO_MANY_SEATS") {
        setLimitHit(true);
      } else if (e.code === "VALIDATION_FAILED") {
        toast("입력값을 확인해 주세요");
      } else if (e.status !== 401) {
        toast("잠시 문제가 생겼어요. 다시 시도해 주세요.");
      }
    } finally {
      setHolding(false);
    }
  };

  const pickedList = [...picked.values()];
  return (
    <PageContainer className="pt-7">
      <TwoColumn
        mainBasis="680px"
        asideLabel="선택 요약"
        main={
          <section aria-label="좌석 선택" className="flex flex-col gap-4">
            <div className="flex flex-wrap justify-between items-end gap-3">
              <div className="flex flex-col gap-0.5">
                {event.data ? (
                  <h1 className="text-2xl font-extrabold tracking-title">{event.data.title}</h1>
                ) : (
                  <Skeleton className="h-7 w-48" />
                )}
                <span className="text-sm text-ink-muted num">
                  {show && event.data ? `${dateTime(show.startsAt)} KST · ${event.data.venue}` : " "}
                </span>
              </div>
              {event.data && (
                <SeatLegend prices={event.data.grades.map((g) => ({ grade: g.grade as Grade, price: g.price }))} />
              )}
            </div>
            {conflict && (
              <InlineAlert tone="warning" onClose={() => setConflict(null)} data-testid="seat-conflict">
                {conflict}
              </InlineAlert>
            )}
            <Card className="p-5 flex flex-wrap gap-5 items-center">
              {seats.data ? (
                <ZonePicker zones={seats.data.zones} zone={zone} onPick={setZone} />
              ) : (
                <Skeleton className="h-[126px] w-full" />
              )}
            </Card>
            {seats.data && seats.data.zone === zone ? (
              <SeatMap data={seats.data} picked={new Set(picked.keys())} onToggle={toggle} />
            ) : (
              <Skeleton className="h-[480px] rounded-card" />
            )}
          </section>
        }
        aside={
          <SelectionSummary
            picked={pickedList}
            limitHit={limitHit}
            admissionSeconds={admissionLeft}
            onRemove={(id) => toggle(id)}
            onHold={hold}
            holding={holding}
          />
        }
      />
    </PageContainer>
  );
}
