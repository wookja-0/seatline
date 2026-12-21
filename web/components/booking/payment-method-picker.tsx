import { RadioCard } from "@/components/ui/radio-card";

export type Method = "card" | "easy" | "bank";
const METHODS: { value: Method; title: string; desc: string }[] = [
  { value: "card", title: "신용·체크카드", desc: "테스트 카드로 결제창에서 승인해요" },
  { value: "easy", title: "간편결제", desc: "테스트 간편결제 계정으로 승인해요" },
  { value: "bank", title: "계좌이체", desc: "테스트 계좌에서 바로 이체해요" },
];

export function PaymentMethodPicker({ value, onChange }: { value: Method; onChange: (m: Method) => void }) {
  return (
    <div role="radiogroup" aria-label="결제 수단" className="flex flex-col gap-2.5">
      {METHODS.map((m) => (
        <RadioCard
          key={m.value}
          checked={value === m.value}
          onSelect={() => onChange(m.value)}
          testId={`pay-method-${m.value}`}
          className="min-h-[68px] px-[18px] py-3.5 rounded-tile"
        >
          <span className="flex flex-col gap-0.5">
            <b className="text-base">{m.title}</b>
            <span className="text-[13px] text-ink-muted">{m.desc}</span>
          </span>
        </RadioCard>
      ))}
    </div>
  );
}
