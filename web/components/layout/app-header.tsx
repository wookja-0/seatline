"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { useSession } from "@/lib/auth";
import { useStepper } from "@/lib/stepper";
import { Badge } from "@/components/ui/badge";
import { SearchIcon } from "@/components/ui/icons";
import { BookingStepper } from "./booking-stepper";
import { Logo } from "./logo";
import { UserMenu } from "./user-menu";

function NavTabs({ home }: { home: boolean }) {
  const path = usePathname();
  const session = useSession();
  const items = [
    { href: "/", label: "공연", on: path === "/" || path.startsWith("/events") },
    ...(home ? [{ href: "/#soon", label: "오픈 예정", on: false }] : []),
    { href: "/me/reservations", label: "내 예매", on: path.startsWith("/me") },
    ...(session?.user.role === "admin" ? [{ href: "/admin", label: "판매 현황", on: path.startsWith("/admin") }] : []),
  ];
  return (
    <nav aria-label="주 메뉴" className="flex gap-1 text-[15px] font-semibold max-sm:order-3 max-sm:basis-full">
      {items.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          prefetch={false}
          aria-current={it.on ? "page" : undefined}
          className={cn("px-3 py-2.5 rounded-lg", it.on ? "bg-fill text-ink" : "text-ink-muted hover:text-ink")}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}

function SearchBox() {
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(q ? `/?q=${encodeURIComponent(q)}` : "/");
      }}
      className="flex items-center gap-2 h-11 px-3.5 rounded-btn-sm bg-fill text-ink-muted basis-[300px] min-w-[200px] max-sm:order-4 max-sm:basis-full"
    >
      <SearchIcon />
      <input
        type="search"
        aria-label="공연 검색"
        placeholder="공연, 공연장 검색"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="flex-1 min-w-0 bg-transparent outline-none text-[15px] text-ink placeholder:text-ink-muted"
      />
    </form>
  );
}

export function AppHeader({
  variant = "browse",
  search,
  step,
}: {
  variant?: "browse" | "flow";
  search?: boolean;
  step?: 1 | 2 | 3 | 4;
}) {
  const dynamic = useStepper();
  const path = usePathname();
  const session = useSession();
  // 관리 화면은 UserMenu 자리에 ADMIN 배지
  const admin = path.startsWith("/admin") && session?.user.role === "admin";
  const stepper =
    dynamic && !dynamic.hidden ? (
      <BookingStepper
        current={dynamic.current ?? 3}
        completed={dynamic.completed}
        failure={dynamic.failure}
        hideLinesOnMobile
      />
    ) : step && !dynamic?.hidden ? (
      <BookingStepper current={step} />
    ) : null;
  return (
    <header className="bg-white border-b border-line">
      {/* 결과 화면(동적 스테퍼)은 640 미만에서 간격을 줄여 스테퍼를 로고와 한 줄에 */}
      <div
        className={cn(
          "max-w-[1200px] mx-auto px-6 py-3 flex flex-wrap items-center gap-x-8 gap-y-3",
          dynamic && !dynamic.hidden && "max-sm:gap-x-4",
        )}
      >
        <Logo link={!(variant === "flow" && step === 1)} />
        {variant === "browse" ? (
          <>
            <NavTabs home={!!search} />
            <div className="flex-1 max-sm:hidden" />
            {search && <SearchBox />}
            {admin ? <UserMenu admin /> : <UserMenu />}
          </>
        ) : (
          <>
            <div className="flex-1" />
            {stepper}
          </>
        )}
      </div>
    </header>
  );
}
