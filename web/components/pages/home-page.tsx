"use client";
import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FeaturedShow } from "@/components/booking/featured-show";
import { ShowCard } from "@/components/booking/show-card";
import { UpcomingOpenCard } from "@/components/booking/upcoming-open-card";
import { PageContainer } from "@/components/layout/page-container";
import { FilterChip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { ShowCardSkeleton, Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { EventDetail, EventItem } from "@/lib/types";

const GENRES = ["전체", "콘서트", "뮤지컬", "연극", "클래식", "페스티벌"];

export function HomePage() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const genre = params.get("genre") ?? "전체";
  const q = (params.get("q") ?? "").trim();

  const list = useQuery({ queryKey: ["events"], queryFn: () => api<{ items: EventItem[] }>("/api/events") });
  const featuredId = list.data?.items.find((e) => e.featured && e.status === "OPEN")?.id;
  const featured = useQuery({
    queryKey: ["event", featuredId],
    queryFn: () => api<EventDetail>(`/api/events/${featuredId}`),
    enabled: !!featuredId,
  });
  if (list.error) throw list.error;

  const items = list.data?.items ?? [];
  const soon = items
    .filter((e) => e.status === "SOON")
    .sort((a, b) => a.openAt.localeCompare(b.openAt))
    .slice(0, 3);
  const matchQ = (e: EventItem) => !q || e.title.includes(q) || e.venue.includes(q);
  const shown = items.filter((e) => (genre === "전체" || e.genre === genre) && matchQ(e));
  const setGenre = (g: string) => {
    const sp = new URLSearchParams(params.toString());
    if (g === "전체") sp.delete("genre");
    else sp.set("genre", g);
    router.replace(sp.size ? `${path}?${sp}` : path, { scroll: false });
  };

  return (
    <PageContainer className="gap-12">
      {featured.data ? <FeaturedShow e={featured.data} /> : <Skeleton className="h-[420px] rounded-card" />}

      {(soon.length > 0 || list.isLoading) && (
        <section aria-labelledby="soon-title" className="flex flex-col gap-4 scroll-mt-6" id="soon">
          <div className="flex justify-between items-baseline gap-3 flex-wrap">
            <h2 id="soon-title" className="text-[22px] font-extrabold tracking-title">
              곧 열리는 예매
            </h2>
            <span className="text-sm text-ink-muted">오픈 시각에는 대기열로 순서대로 입장해요</span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
            {list.isLoading
              ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-[98px] rounded-tile" />)
              : soon.map((e) => <UpcomingOpenCard key={e.id} e={e} />)}
          </div>
        </section>
      )}

      <section aria-labelledby="all" className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="all" className="text-[22px] font-extrabold tracking-title">
            전체 공연
          </h2>
          <div role="group" aria-label="장르" className="flex gap-2 flex-wrap">
            {GENRES.map((g) => (
              <FilterChip
                key={g}
                label={g}
                count={
                  g === "전체" ? items.filter(matchQ).length : items.filter((e) => e.genre === g && matchQ(e)).length
                }
                on={genre === g}
                onClick={() => setGenre(g)}
                testId={`chip-${g}`}
              />
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(250px,42%),1fr))] gap-x-4 sm:gap-x-5 gap-y-8">
            {Array.from({ length: 6 }, (_, i) => (
              <ShowCardSkeleton key={i} />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState variant="plain" title="이 장르의 공연이 아직 없어요" />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(250px,42%),1fr))] gap-x-4 sm:gap-x-5 gap-y-8">
            {shown.map((e) => (
              <ShowCard key={e.id} e={e} />
            ))}
          </div>
        )}
      </section>
    </PageContainer>
  );
}
