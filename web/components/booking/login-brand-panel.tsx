import { Logo } from "@/components/layout/logo";

// 좌석 점 12×6, 4행 7·8열 brand, 나머지는 행·열 해시로 빈 좌석·선점·판매 색을 고른다
const DOTS = Array.from({ length: 72 }, (_, i) => {
  const r = Math.floor(i / 12);
  const c = i % 12;
  const h = (r * 5 + c * 7 + r * c) % 11;
  if (r === 3 && (c === 6 || c === 7)) return "bg-brand";
  return h < 3 ? "bg-white/12" : h < 5 ? "bg-seat-held" : "bg-white/32";
});

export function LoginBrandPanel() {
  return (
    <section
      aria-hidden="true"
      className="flex-[1_1_380px] min-h-[200px] bg-ink text-white p-[clamp(24px,6vw,40px)] flex flex-col justify-between gap-8"
    >
      <Logo tone="light" link={false} />
      <div className="login-dots grid grid-cols-12 gap-1.5 max-w-[320px] max-sm:max-w-[240px] max-sm:gap-1">
        {DOTS.map((cls, i) => (
          <span key={i} className={`block aspect-square rounded-[4px_4px_3px_3px] ${cls}`} />
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <span className="text-[clamp(26px,6vw,32px)] font-extrabold leading-[1.25] tracking-display">
          기다림은 짧게,
          <br />
          좌석은 확실하게.
        </span>
        <span className="text-[15px] leading-relaxed text-line-strong">
          로그인하면 대기열 입장, 좌석 선점, 예매 내역을 바로 쓸 수 있어요.
        </span>
      </div>
    </section>
  );
}
