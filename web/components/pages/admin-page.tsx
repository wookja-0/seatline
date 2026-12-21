"use client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { GradeRateBars } from "@/components/admin/grade-rate-bars";
import { HourlyBarChart } from "@/components/admin/hourly-bar-chart";
import { KpiTile } from "@/components/admin/kpi-tile";
import { ShowSalesTable } from "@/components/admin/show-sales-table";
import { PageContainer } from "@/components/layout/page-container";
import { Forbidden } from "@/components/Forbidden";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { defaultEventId, queueSummary } from "@/lib/admin";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { guardHref, useHydrated, useSession } from "@/lib/auth";
import { count, dateTime, percent, shortDateTime } from "@/lib/format";
import type { EventItem, HourlyReport, QueueStats, SalesReport } from "@/lib/types";

// 판매 현황(/admin). 5분마다 다시 불러온다. role≠admin 이면 403 화면.
const REFRESH = 5 * 60_000;

export function AdminPage() {
  const session = useSession();
  const hydrated = useHydrated();
  const router = useRouter();
  useEffect(() => {
    if (hydrated && !session) router.replace(guardHref("/admin"));
  }, [hydrated, session, router]);
  if (!hydrated || !session) return null;
  if (session.user.role !== "admin") return <Forbidden />;
  return <Dashboard />;
}

function Dashboard() {
  const [picked, setPicked] = useState<string>();
  const events = useQuery({ queryKey: ["events"], queryFn: () => api<{ items: EventItem[] }>("/api/events") });
  const items = events.data?.items ?? [];
  const eventId = picked ?? defaultEventId(items);

  const sales = useQuery({
    queryKey: ["admin-sales", eventId],
    queryFn: () => api<SalesReport>(`/api/analytics/shows/${eventId}/sales`, { auth: true }),
    enabled: !!eventId,
    refetchInterval: REFRESH,
  });
  const hourly = useQuery({
    queryKey: ["admin-hourly", eventId],
    queryFn: () => api<HourlyReport>(`/api/analytics/shows/${eventId}/hourly`, { auth: true }),
    enabled: !!eventId,
    refetchInterval: REFRESH,
  });
  // 대기열은 회차마다 따로 있다. 실패한 회차는 빼고 합친다.
  const queues = useQueries({
    queries: (sales.data?.shows ?? []).map((s) => ({
      queryKey: ["queue-stats", s.showId],
      queryFn: () => api<QueueStats>(`/api/queue/${s.showId}/stats`),
      refetchInterval: REFRESH,
      retry: false,
    })),
  });

  const err = sales.error ?? hourly.error;
  if (err instanceof ApiError && err.status === 403) return <Forbidden />;
  // 다시 불러오기 실패는 이전 데이터를 그대로 보여 준다
  if (events.error) throw events.error;
  if (sales.error && !sales.data) throw sales.error;
  if (hourly.error && !hourly.data) throw hourly.error;

  const r = sales.data;
  const queue = queueSummary(queues.map((q) => q.data));
  const queueLoading = queues.some((q) => q.isPending);

  return (
    <PageContainer className="gap-6">
      <div className="flex flex-wrap justify-between items-end gap-4">
        <div className="flex flex-col gap-1.5 min-w-0">
          <h1 className="text-[30px] font-extrabold tracking-display">판매 현황</h1>
          <p className="text-sm text-ink-muted num" data-testid="admin-as-of">
            {r ? `5분마다 갱신 · 기준 ${dateTime(r.asOf)} KST` : "5분마다 갱신"}
          </p>
        </div>
        <label className="flex flex-col gap-1.5 min-w-0 max-w-full text-[13px] font-semibold text-ink-muted">
          공연
          <select
            data-testid="admin-show-select"
            value={eventId ?? ""}
            onChange={(e) => setPicked(e.target.value)}
            disabled={items.length === 0}
            className="h-11 min-w-[240px] max-w-full rounded-btn-sm border border-line-strong bg-white px-3 text-[15px] font-semibold text-ink"
          >
            {items.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        {r ? (
          <>
            <KpiTile
              testId="kpi-sold"
              label="판매 좌석"
              value={count(r.sold)}
              unit={` / ${count(r.capacity)}`}
              sub={`판매율 ${percent(r.capacity ? r.sold / r.capacity : 0)}`}
              tone={r.sold > 0 ? "good" : "neutral"}
            />
            <KpiTile
              testId="kpi-revenue"
              label="판매 금액"
              value={count(r.revenue)}
              unit="원"
              sub={`${count(r.shows.length)}개 회차 합계`}
            />
            <KpiTile
              testId="kpi-payment-rate"
              label="결제 성공률"
              value={r.payment.attempts > 0 ? percent(r.payment.completed / r.payment.attempts) : "—"}
              sub={`거절 ${count(r.payment.declined)} · 이탈 ${count(r.payment.abandoned)} / 시도 ${count(r.payment.attempts)}건`}
              tone={r.payment.declined + r.payment.abandoned > 0 ? "bad" : "neutral"}
            />
            {queue || !queueLoading ? (
              <KpiTile
                testId="kpi-queue"
                label="현재 대기열"
                value={queue ? count(queue.waiting) : "—"}
                unit={queue ? "명" : undefined}
                sub={queue ? `오픈 직후 최대 ${count(queue.peak)}명` : undefined}
              />
            ) : (
              <Skeleton className="h-[130px] rounded-card" />
            )}
          </>
        ) : (
          [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[130px] rounded-card" />)
        )}
      </div>

      <div className="flex flex-wrap gap-4">
        <Section
          id="by-hour"
          title="시간대별 예매"
          className="flex-[999_1_560px]"
          aside={hourly.data && `${shortDateTime(hourly.data.openAt)} 오픈 이후 · 매수`}
        >
          {hourly.data ? <HourlyBarChart buckets={hourly.data.buckets} /> : <Skeleton className="h-[270px]" />}
        </Section>
        <Section id="by-grade" title="등급별 판매율" className="flex-[1_1_300px] gap-[18px]">
          {r ? <GradeRateBars grades={r.grades} /> : <Skeleton className="h-[160px]" />}
        </Section>
      </div>

      <Section id="by-show" title="회차별 현황" className="gap-3.5">
        {r ? <ShowSalesTable report={r} /> : <Skeleton className="h-[180px]" />}
      </Section>
    </PageContainer>
  );
}

function Section({
  id,
  title,
  aside,
  className,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card as="section" aria-labelledby={id} className={cn("min-w-0 p-5.5 flex flex-col gap-4", className)}>
      <div className="flex justify-between items-baseline flex-wrap gap-2">
        <h2 id={id} className="text-[17px] font-bold">
          {title}
        </h2>
        {aside && <span className="text-[13px] text-ink-muted num">{aside}</span>}
      </div>
      {children}
    </Card>
  );
}
