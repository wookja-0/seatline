import { Checkbox } from "@/components/ui/checkbox";

const NOTES = [
  "결제창에서 승인하면 예매가 확정돼요. 승인 전에는 청구되지 않아요.",
  "선점 시간 안에 결제를 마치지 못하면 좌석이 자동으로 풀려요.",
  "확정 후 취소하면 결제 수단으로 전액 환불돼요.",
];

export function AgreementBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="bg-white border border-line rounded-tile px-[18px] py-4 flex flex-col gap-3">
      <Checkbox
        label="주문 내용을 확인했고 결제에 동의해요"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid="checkout-agree"
      />
      <ul className="list-disc pl-8 text-[13px] text-ink-muted flex flex-col gap-1.5">
        {NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}
