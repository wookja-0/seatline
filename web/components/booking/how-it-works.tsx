import { cn } from "@/lib/cn";

const STEPS = [
  ["대기열", "들어온 순서대로 좌석 선택 화면에 입장해요. 새로고침해도 순번은 그대로예요."],
  ["좌석 선점", "입장 후 10분 안에 좌석을 골라요. 고른 좌석은 5분 동안 나만 결제할 수 있어요."],
  ["결제", "결제 수단을 고르고 결제창에서 승인해요. 5분 안에 끝내지 않으면 선점이 풀리고 청구도 되지 않아요."],
  ["예매 확정", "결제가 확인되면 확정되고, 가입한 메일로 예매 내역을 보내드려요."],
];

export function HowItWorks() {
  return (
    <ol className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-6">
      {STEPS.map(([title, body], i) => {
        const last = i === STEPS.length - 1;
        return (
          <li key={title} className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <span
                className={cn(
                  "size-8 rounded-full text-white text-sm font-bold grid place-items-center num",
                  last ? "bg-brand" : "bg-ink",
                )}
              >
                {i + 1}
              </span>
              {!last && <span aria-hidden="true" className="flex-1 h-0.5 bg-line" />}
            </div>
            <p className="text-base font-bold">{title}</p>
            <p className="text-sm text-ink-muted leading-[1.6]">{body}</p>
          </li>
        );
      })}
    </ol>
  );
}
