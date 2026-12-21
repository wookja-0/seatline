import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TimerIcon, XIcon } from "@/components/ui/icons";
import { TimerBox } from "@/components/ui/timer-box";
import { won } from "@/lib/format";
import type { Reservation } from "@/lib/types";
import { ProcessTimeline, type Step } from "./process-timeline";
import { TicketStub } from "./ticket-stub";

export type ResultKind = "pending" | "confirmed" | "failed" | "expired" | "cancelled";

export function ResultPanel({
  kind,
  r,
  steps,
  seconds,
}: {
  kind: ResultKind;
  r: Reservation;
  steps: Step[];
  seconds: number;
}) {
  if (kind === "pending") {
    return (
      <Card hero className="p-8 flex flex-col gap-6" aria-live="polite">
        <div className="flex flex-wrap justify-between gap-5">
          <div className="flex-[1_1_280px] flex flex-col gap-3 items-start">
            <StatusPill tone="warning" data-testid="reservation-status">
              승인 확인 중
            </StatusPill>
            <h1 className="text-[clamp(24px,6vw,28px)] font-extrabold tracking-title">결제 승인을 확인하고 있어요</h1>
            <p className="text-[15px] text-ink-muted leading-relaxed break-keep">
              결제창에서 승인한 결제를 PG에 최종 승인 요청했어요. 결과가 나오면 이 화면이 자동으로 바뀌어요.
            </p>
          </div>
          <div className="flex-none">
            <TimerBox size="lg" label="좌석 선점 남은 시간" seconds={seconds} testId="hold-timer" />
          </div>
        </div>
        <ProcessTimeline steps={steps} />
      </Card>
    );
  }
  if (kind === "confirmed") {
    return (
      <section className="flex flex-col gap-5" aria-live="polite">
        <div className="flex flex-col gap-2 items-start">
          <StatusPill tone="success" data-testid="reservation-status">
            예매 확정
          </StatusPill>
          <h1 className="text-[clamp(24px,6vw,30px)] font-extrabold tracking-title">예매가 완료됐어요</h1>
          <p className="text-[15px] text-ink-muted">가입한 메일로 예매 내역을 보냈어요.</p>
        </div>
        <TicketStub r={r} />
        <div className="flex flex-wrap gap-3 [&>*]:flex-[1_1_200px]">
          <Button variant="dark" size="md" href="/me/reservations" data-testid="result-my">
            내 예매 보기
          </Button>
          <Button variant="outline" size="md" href="/">
            다른 공연 보기
          </Button>
        </div>
      </section>
    );
  }
  const reselect = `/shows/${r.showId}/seats?event=${r.eventId}`;
  const content: Record<
    Exclude<ResultKind, "pending" | "confirmed">,
    { icon: React.ReactNode; title: string; body: string; actions: React.ReactNode }
  > = {
    failed: {
      icon: (
        <span className="size-16 rounded-full bg-brand-soft text-brand grid place-items-center">
          <XIcon size={28} />
        </span>
      ),
      title: "결제가 완료되지 않았어요",
      body: "결제가 3번 실패해서 좌석 선점이 풀렸어요. 청구된 금액은 없어요.",
      actions: (
        <>
          <Button size="md" href={reselect} data-testid="result-retry">
            좌석 다시 고르기
          </Button>
          <Button variant="outline" size="md" href={`/events/${r.eventId}`}>
            공연 정보로
          </Button>
        </>
      ),
    },
    expired: {
      icon: (
        <span className="size-16 rounded-full bg-fill text-ink-muted grid place-items-center">
          <TimerIcon size={28} />
        </span>
      ),
      title: "선점 시간이 지나 예매가 취소됐어요",
      body: "5분 안에 결제가 끝나지 않았어요. 결제창에서 늦게 승인했더라도 최종 승인은 하지 않았기 때문에 청구된 금액은 없어요.",
      actions: (
        <>
          <Button size="md" href={reselect} data-testid="result-retry">
            좌석 다시 고르기
          </Button>
          <Button variant="outline" size="md" href="/me/reservations" data-testid="result-my">
            내 예매
          </Button>
        </>
      ),
    },
    cancelled: {
      icon: (
        <span className="size-16 rounded-full bg-fill text-ink-muted grid place-items-center">
          <XIcon size={28} />
        </span>
      ),
      title: "예매가 취소됐어요",
      body:
        r.reason === "REFUNDED"
          ? `결제 금액 ${won(r.amount)}은 결제 수단으로 환불돼요.`
          : "좌석 선점을 취소했어요. 청구된 금액은 없어요.",
      actions: (
        <>
          <Button size="md" href={`/events/${r.eventId}`} data-testid="result-retry">
            공연 정보로
          </Button>
          <Button variant="outline" size="md" href="/me/reservations" data-testid="result-my">
            내 예매
          </Button>
        </>
      ),
    },
  };
  const c = content[kind];
  return (
    <Card hero className="p-8 flex flex-col items-start gap-4" aria-live="polite">
      {c.icon}
      <h1
        data-testid="reservation-status"
        data-status={kind}
        className="text-[clamp(24px,6vw,28px)] font-extrabold tracking-title"
      >
        {c.title}
      </h1>
      <p className="text-[15px] text-ink-muted leading-relaxed">{c.body}</p>
      <div className="flex flex-wrap gap-3 w-full pt-2 [&>*]:flex-[1_1_200px]">{c.actions}</div>
    </Card>
  );
}
