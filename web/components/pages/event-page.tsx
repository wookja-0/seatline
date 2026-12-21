"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { GradeAvailability } from "@/components/booking/grade-availability";
import { HowItWorks } from "@/components/booking/how-it-works";
import { Poster } from "@/components/booking/poster";
import { QueueStatusInline } from "@/components/booking/queue-status-inline";
import { ShowDateTile } from "@/components/booking/show-date-tile";
import { PageContainer } from "@/components/layout/page-container";
import { Badge, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import { getSession, loginHref } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { won } from "@/lib/format";
import { eventStatus, gradeSwatch, type Grade } from "@/lib/status";
import type { EventDetail } from "@/lib/types";

// "2027.01.16(토) – 01.17(일)"
function period(a: string, b: string) {
  const f = (iso: string) =>
    Object.fromEntries(
      new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        weekday: "short",
      })
        .formatToParts(new Date(`${iso}T12:00:00+09:00`))
        .map((x) => [x.type, x.value]),
    );
  const x = f(a);
  const y = f(b);
  if (a === b) return `${x.year}.${x.month}.${x.day}(${x.weekday})`;
  return `${x.year}.${x.month}.${x.day}(${x.weekday}) – ${x.year === y.year ? "" : `${y.year}.`}${y.month}.${y.day}(${y.weekday})`;
}

export function EventPage({ id }: { id: string }) {
  const router = useRouter();
  const q = useQuery({
    queryKey: ["event", id],
    queryFn: () => api<EventDetail>(`/api/events/${id}`),
    refetchInterval: 10_000,
  });
  const [picked, setPicked] = useState<string | null>(null);

  if (q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 400)) {
    return (
      <PageContainer className="pt-0">
        <ErrorState kind={404} />
      </PageContainer>
    );
  }
  if (q.error) throw q.error;
  const e = q.data;
  if (!e) {
    return (
      <PageContainer className="pt-6">
        <Skeleton className="h-5 w-64" />
        <div className="flex flex-wrap gap-8">
          <Skeleton className="w-[280px] aspect-[3/4] rounded-card" />
          <Skeleton className="flex-1 min-w-[280px] h-[420px] rounded-card" />
        </div>
      </PageContainer>
    );
  }
  const st = eventStatus(e.status, e.openAt);
  const showId = picked ?? e.shows.find((s) => !s.soldOut)?.id ?? e.shows[0]?.id;
  const show = e.shows.find((s) => s.id === showId);
  const allSold = e.shows.every((s) => s.soldOut);

  const book = () => {
    if (!show) return;
    const target = `/shows/${show.id}/queue?event=${e.id}`;
    if (!getSession()) router.push(loginHref(target));
    else router.push(target);
  };

  return (
    <PageContainer className="pt-6">
      <nav aria-label="현재 위치" className="text-sm text-ink-muted flex gap-2 items-center">
        <Link href="/" className="hover:text-ink">
          공연
        </Link>
        <span aria-hidden="true">›</span>
        <Link href={`/?genre=${encodeURIComponent(e.genre)}`} className="hover:text-ink">
          {e.genre}
        </Link>
        <span aria-hidden="true">›</span>
        <span className="text-ink font-semibold">{e.title}</span>
      </nav>

      <div className="flex flex-wrap gap-8 items-start content-start">
        <div className="flex-[999_1_560px] min-w-0 flex flex-wrap gap-8 items-start content-start">
          <Poster
            size="detail"
            color={e.posterColor}
            motif={e.posterMotif}
            titleEn={e.titleEn}
            year={e.startDate.slice(0, 4)}
            soldOut={e.status === "SOLDOUT"}
            className="flex-[0_0_280px]"
          />
          <div className="flex-[1_1_280px] min-w-0 flex flex-col gap-5">
            <div className="flex gap-2 flex-wrap">
              <StatusPill tone={st.tone} data-testid="event-status">
                {st.label}
              </StatusPill>
              <Badge tone="outline" className="rounded-full px-2.5 py-1.5 text-[13px]">
                {e.genre}
              </Badge>
            </div>
            <h1 className="text-[clamp(30px,6vw,40px)] font-extrabold tracking-display leading-[1.15] break-keep">
              {e.title}
            </h1>
            <dl className="grid grid-cols-[80px_1fr] gap-x-4 gap-y-3 text-base">
              <dt className="text-ink-muted">기간</dt>
              <dd className="font-semibold num">{period(e.startDate, e.endDate)}</dd>
              <dt className="text-ink-muted">장소</dt>
              <dd className="font-semibold">{e.venue}</dd>
              <dt className="text-ink-muted">관람시간</dt>
              <dd className="font-semibold num">
                {e.runningMinutes}분{e.intermissionMinutes > 0 && ` (인터미션 ${e.intermissionMinutes}분)`}
              </dd>
              <dt className="text-ink-muted">관람등급</dt>
              <dd className="font-semibold">{e.ageRating}</dd>
            </dl>
            <div className="bg-white border border-line rounded-tile px-[18px] py-1.5">
              {e.grades.map((g, i) => (
                <div
                  key={g.grade}
                  className={cn(
                    "flex justify-between items-center py-3 text-[15px]",
                    i < e.grades.length - 1 && "border-b border-line",
                  )}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={cn("size-3 rounded-[4px] border-[1.5px]", gradeSwatch[g.grade as Grade])}
                    />
                    {g.grade}석
                  </span>
                  <b className="num">{won(g.price)}</b>
                </div>
              ))}
            </div>
          </div>
        </div>

        <Card as="aside" elevated aria-label="예매" className="flex-[1_1_360px] min-w-0 p-6 flex flex-col gap-5">
          <div className="flex flex-col gap-2.5">
            <h2 className="text-[15px] font-bold">날짜 · 회차</h2>
            <div role="radiogroup" aria-label="회차" className="grid grid-cols-2 gap-2.5">
              {e.shows.map((s) => (
                <ShowDateTile key={s.id} show={s} selected={s.id === showId} onSelect={() => setPicked(s.id)} />
              ))}
            </div>
          </div>
          {show && (
            <div className="flex flex-col gap-3">
              <h2 className="text-[15px] font-bold">등급별 잔여석</h2>
              <GradeAvailability show={show} />
            </div>
          )}
          {show && e.status === "OPEN" && <QueueStatusInline showId={show.id} />}
          {e.status === "SOON" ? (
            <Button size="lg" disabled className="w-full" data-testid="event-book">
              {st.label}
            </Button>
          ) : allSold || show?.soldOut ? (
            <Button size="lg" disabled className="w-full" data-testid="event-book">
              매진
            </Button>
          ) : (
            <Button size="lg" onClick={book} className="w-full" data-testid="event-book">
              예매하기
            </Button>
          )}
          <p className="text-[13px] text-ink-muted text-center">대기열을 거쳐 좌석 선택으로 이동해요. 1인 최대 4매.</p>
        </Card>
      </div>

      <Card className="p-7 flex flex-col gap-6">
        <h2 className="text-xl font-extrabold tracking-title">예매는 이렇게 진행돼요</h2>
        <HowItWorks />
      </Card>
    </PageContainer>
  );
}
