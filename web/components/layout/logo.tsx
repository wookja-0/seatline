import Link from "next/link";

export function LogoMark({ light }: { light?: boolean }) {
  const c = light ? "#FFFFFF" : "var(--color-ink)";
  return (
    <svg width="30" height="14" viewBox="0 0 30 14" aria-hidden="true">
      <rect x="0" y="2" width="8" height="10" rx="2.5" fill={c} />
      <rect x="11" y="2" width="8" height="10" rx="2.5" fill={c} />
      <rect x="22" y="2" width="8" height="10" rx="2.5" fill="var(--color-brand)" />
    </svg>
  );
}

export function Logo({ tone = "dark", link = true }: { tone?: "dark" | "light"; link?: boolean }) {
  const inner = (
    <>
      <LogoMark light={tone === "light"} />
      <span className="text-[21px] font-extrabold tracking-display">seatline</span>
    </>
  );
  if (!link) return <span className="inline-flex items-center gap-2 min-h-11">{inner}</span>;
  return (
    <Link href="/" aria-label="seatline 홈" className="inline-flex items-center gap-2 min-h-11">
      {inner}
    </Link>
  );
}
