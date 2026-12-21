import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { ArrowRight } from "@/components/ui/icons";
import { count, dateTime, shortDateTime, won } from "@/lib/format";
import { gradeText, type Grade } from "@/lib/status";
import type { EventDetail } from "@/lib/types";
import { Poster } from "./poster";

export function FeaturedShow({ e }: { e: EventDetail }) {
  const left = e.shows.reduce((n, s) => n + s.left.VIP + s.left.R + s.left.S, 0);
  const total = e.shows.reduce((n, s) => n + s.total.VIP + s.total.R + s.total.S, 0);
  const [first, ...rest] = e.shows;
  const when = first
    ? [dateTime(first.startsAt), ...rest.map((s) => shortDateTime(s.startsAt))].join(" · ") + " KST"
    : "";
  return (
    <section
      aria-label="지금 예매중"
      className="flex flex-wrap bg-white border border-line rounded-card overflow-hidden"
    >
      <div className="flex-[1_1_460px] min-w-0 p-[clamp(24px,5vw,40px)] flex flex-col gap-5 justify-center">
        <div className="flex gap-2 flex-wrap items-center">
          <StatusPill tone="success">예매중</StatusPill>
          <span className="text-[13px] font-semibold text-ink-muted">
            {e.genre} · {e.ageRating} · {e.runningMinutes}분
          </span>
        </div>
        <h1 className="text-[clamp(34px,7vw,48px)] leading-[1.1] font-extrabold tracking-display break-keep">
          {e.title}
        </h1>
        <p className="text-[17px] leading-relaxed text-ink-muted num">
          {when}
          <br />
          {e.venue}
        </p>
        <div className="grid grid-cols-3 gap-2.5 max-w-[460px]">
          {e.grades.map((g) => (
            <div
              key={g.grade}
              className="border border-line rounded-btn py-3 px-[clamp(10px,2.5vw,14px)] flex flex-col gap-1"
            >
              <span className={`text-xs font-bold ${gradeText[g.grade as Grade]}`}>{g.grade}</span>
              <span className="text-[clamp(14px,3.6vw,16px)] font-bold num whitespace-nowrap">{won(g.price)}</span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-3 flex-wrap pt-1">
          <Button
            href={`/events/${e.id}`}
            size="md"
            icon={<ArrowRight />}
            data-testid="featured-cta"
            className="px-[26px] rounded-btn"
          >
            예매하기
          </Button>
          <span className="text-sm text-ink-muted">
            잔여 <b className="text-ink num">{count(left)}</b> / <span className="num">{count(total)}</span>석
          </span>
        </div>
      </div>
      <Poster
        size="hero"
        color={e.posterColor}
        motif={e.posterMotif}
        titleEn={e.titleEn}
        year={e.startDate.slice(0, 4)}
        className="flex-[0_1_420px] min-w-[280px]"
      />
    </section>
  );
}
