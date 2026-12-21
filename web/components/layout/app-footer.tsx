"use client";
import { useAppVersion } from "@/lib/app-version";

export function AppFooter({ tagline = true }: { tagline?: boolean }) {
  const version = useAppVersion();
  return (
    <footer className="bg-white border-t border-line">
      <div className="max-w-[1200px] mx-auto p-6 flex flex-wrap justify-between items-center gap-2 text-[13px] text-ink-muted">
        <span>
          <b className="text-ink font-extrabold tracking-title">seatline</b>
          {tagline && " · Kafka와 Istio로 만든 티켓 예매 MSA"} · 모든 시간은 KST
        </span>
        <span className="num" data-testid="footer-version">
          web {version}
        </span>
      </div>
    </footer>
  );
}
