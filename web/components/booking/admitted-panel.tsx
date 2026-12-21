import { Button } from "@/components/ui/button";
import { CheckIcon } from "@/components/ui/icons";

export function AdmittedPanel({ onEnter }: { onEnter: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 text-center w-full">
      <span className="size-[88px] rounded-full bg-success-soft text-success grid place-items-center">
        <CheckIcon size={44} />
      </span>
      <h1 className="mt-1 text-[26px] font-extrabold tracking-title">입장했어요</h1>
      <p className="mt-0.5 text-base text-ink-muted leading-relaxed">
        지금부터 <b className="text-ink">10분</b> 안에 좌석을 골라 주세요.
        <br />
        시간이 지나면 대기열로 돌아가요.
      </p>
      <Button size="lg" className="w-full max-w-[360px]" onClick={onEnter} data-testid="queue-enter-seats">
        좌석 선택하기
      </Button>
    </div>
  );
}
