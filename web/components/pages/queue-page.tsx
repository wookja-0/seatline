"use client";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdmittedPanel } from "@/components/booking/admitted-panel";
import { QueueRing } from "@/components/booking/queue-ring";
import { QueueStats } from "@/components/booking/queue-stats";
import { ShowMiniCard } from "@/components/booking/show-mini-card";
import { TipList } from "@/components/booking/tip-list";
import { PageContainer } from "@/components/layout/page-container";
import { TwoColumn } from "@/components/layout/two-column";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { setAdmission } from "@/lib/admission";
import { ApiError, api } from "@/lib/api";
import { guardHref, useHydrated, useSession } from "@/lib/auth";
import { clockKST, shortDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import type { EventDetail, EventItem } from "@/lib/types";

interface Waiting {
  state: "WAITING";
  rank: number;
  initialRank: number;
  admitRate: number;
  checkedAt: string;
}
interface Admitted {
  state: "ADMITTED";
  admissionToken: string;
  expiresAt: string;
}

async function findEvent(showId: string, eventId: string | null): Promise<EventDetail | null> {
  if (eventId) return api<EventDetail>(`/api/events/${eventId}`);
  for (const e of (await api<{ items: EventItem[] }>("/api/events")).items) {
    const d = await api<EventDetail>(`/api/events/${e.id}`);
    if (d.shows.some((s) => s.id === showId)) return d;
  }
  return null;
}

export function QueuePage({ showId }: { showId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const session = useSession();
  const hydrated = useHydrated();
  const eventId = params.get("event");
  const [st, setSt] = useState<Waiting | Admitted | null>(null);
  const [checked, setChecked] = useState<string>("");
  const [limited, setLimited] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const backoff = useRef(0);
  const ev = useQuery({
    queryKey: ["event-of-show", showId],
    queryFn: () => findEvent(showId, eventId),
    enabled: !!session,
  });
  const seatsHref = `/shows/${showId}/seats${eventId ? `?event=${eventId}` : ""}`;

  useEffect(() => {
    if (hydrated && !session) router.replace(guardHref());
  }, [hydrated, session, router]);

  // "ok" 진입함, "retry" 잠시 후 다시(429), "stop" 더 하지 않음(오픈 전·없는 회차)
  const enter = useCallback(async (): Promise<"ok" | "retry" | "stop"> => {
    try {
      await api(`/api/queue/${showId}/enter`, { method: "POST", auth: true });
      setLimited(false);
      return "ok";
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === "QUEUE_NOT_OPEN") {
        const at = typeof e.details.openAt === "string" ? shortDateTime(e.details.openAt) : "";
        toast(`아직 예매가 열리지 않았어요. ${at} 오픈`);
        router.replace(eventId ? `/events/${eventId}` : "/");
        return "stop";
      }
      if (e.status === 404) {
        setNotFound(true);
        return "stop";
      }
      if (e.status === 429) setLimited(true);
      return "retry";
    }
  }, [showId, eventId, router]);

  // 진입 → 2초 폴링(429면 지수 백오프 1·2·4·8초, 최대 30초)
  useEffect(() => {
    if (!session) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      let delay = 2000;
      try {
        const s = await api<Waiting | Admitted>(`/api/queue/${showId}/status`, { auth: true });
        setLimited(false);
        backoff.current = 0;
        setSt(s);
        setChecked(new Date().toISOString());
        if (s.state === "ADMITTED") {
          setAdmission(showId, { token: s.admissionToken, expiresAt: s.expiresAt });
          setTimeout(() => !stop && router.push(seatsHref), 1000);
          return;
        }
      } catch (e) {
        if (e instanceof ApiError && e.code === "NOT_IN_QUEUE") {
          if ((await enter()) === "stop") return;
        } else if (e instanceof ApiError && e.status === 429) {
          setLimited(true);
          backoff.current = Math.min(30_000, backoff.current ? backoff.current * 2 : 1000);
          delay = backoff.current;
        } else if (e instanceof ApiError && e.status === 404) {
          setNotFound(true);
          return;
        }
      }
      if (!stop) timer = setTimeout(tick, delay);
    };
    // 처음 진입: 429면 status를 부르지 않고 진입을 1·2·4…초(최대 30초) 뒤 다시 시도
    let wait = 1000;
    const start = async () => {
      const r = await enter();
      if (stop || r === "stop") return;
      if (r === "ok") return tick();
      timer = setTimeout(start, wait);
      wait = Math.min(30_000, wait * 2);
    };
    start();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [session, showId, enter, router, seatsHref]);

  if (notFound) {
    return (
      <PageContainer className="pt-0">
        <ErrorState kind={404} />
      </PageContainer>
    );
  }
  if (!session) return null;
  const leave = async () => {
    try {
      await api(`/api/queue/${showId}`, { method: "DELETE", auth: true });
    } finally {
      router.push(eventId ? `/events/${eventId}` : "/");
    }
  };
  const show = ev.data?.shows.find((s) => s.id === showId);
  const pct = st?.state === "WAITING" && st.initialRank > 0 ? ((st.initialRank - st.rank) / st.initialRank) * 100 : 0;

  return (
    <PageContainer width="flow" className="pt-12">
      {limited && (
        <InlineAlert tone="warning" data-testid="rate-limit-alert">
          접속자가 많아요. 잠시 후 자동으로 다시 시도해요.
        </InlineAlert>
      )}
      <TwoColumn
        mainBasis="520px"
        asideBasis="300px"
        asideLabel="공연 정보"
        main={
          <Card hero className="px-8 py-10 flex flex-col items-center text-center gap-7" aria-live="polite">
            {st?.state === "ADMITTED" ? (
              <AdmittedPanel onEnter={() => router.push(seatsHref)} />
            ) : (
              <>
                <div className="flex flex-col items-center gap-3">
                  <StatusPill tone="warning" data-testid="queue-state">
                    대기 중
                  </StatusPill>
                  <h1 className="text-[26px] leading-tight font-extrabold tracking-title break-keep">
                    곧 좌석 선택 화면으로 입장해요
                  </h1>
                </div>
                {!st ? (
                  <Skeleton className="size-[228px] rounded-full" />
                ) : (
                  <>
                    <QueueRing rank={st.rank} pct={pct} />
                    <QueueStats ahead={st.rank - 1} etaSeconds={st.rank / st.admitRate} />
                  </>
                )}
              </>
            )}
            <div className="w-full border-t border-line pt-4 flex flex-wrap justify-between gap-2 text-[13px] text-ink-muted">
              <span>2초마다 자동으로 갱신돼요</span>
              <span className="num">마지막 갱신 {checked ? clockKST(checked) : "--:--:--"} KST</span>
            </div>
          </Card>
        }
        aside={
          <div className="flex flex-col gap-4">
            {ev.data ? (
              <ShowMiniCard e={ev.data} startsAt={show?.startsAt} />
            ) : (
              <Skeleton className="h-[124px] rounded-card" />
            )}
            <TipList />
            <Button variant="outline" size="base" className="w-full" onClick={leave} data-testid="queue-cancel">
              대기 취소
            </Button>
          </div>
        }
      />
    </PageContainer>
  );
}
