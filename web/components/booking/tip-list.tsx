import { Card } from "@/components/ui/card";
import { CheckIcon } from "@/components/ui/icons";

const Refresh = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
    className="text-warning flex-none mt-0.5"
  >
    <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);
const Monitor = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
    className="text-ink-muted flex-none mt-0.5"
  >
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);

export function TipList() {
  return (
    <Card className="p-5 flex flex-col gap-3.5">
      <h2 className="text-[15px] font-bold">기다리는 동안</h2>
      <ul className="flex flex-col gap-3 text-sm leading-[1.6]">
        <li className="flex gap-[10px] break-keep">
          <Refresh />
          새로고침해도 순번은 그대로예요. 창을 닫고 1분이 지나면 대기열에서 빠져요.
        </li>
        <li className="flex gap-[10px] break-keep">
          <Monitor />
          여러 창에서 접속해도 순번은 하나예요. 좌석 선택은 마지막으로 입장한 창에서만 할 수 있어요.
        </li>
        <li className="flex gap-[10px] break-keep">
          <CheckIcon size={18} strokeWidth={2} className="text-ink-muted flex-none mt-0.5" />
          1인 최대 4매까지 고를 수 있어요.
        </li>
      </ul>
    </Card>
  );
}
