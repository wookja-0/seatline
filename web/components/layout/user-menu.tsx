"use client";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronDownIcon } from "@/components/ui/icons";
import { loginHref, logout, useHydrated, useSession } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";

/** 헤더 오른쪽 사용자 메뉴. 누르면 내 예매·로그아웃.
 *  admin: 관리 화면에서는 같은 메뉴를 ADMIN 배지로 연다. */
export function UserMenu({ admin = false }: { admin?: boolean }) {
  const session = useSession();
  const hydrated = useHydrated();
  const path = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!hydrated) return <span className="ml-auto min-h-11 w-24" aria-hidden="true" />;
  if (!session) {
    return (
      <Button variant="dark" size="sm" href={loginHref(path)} className="ml-auto sm:ml-0" data-testid="header-login">
        로그인
      </Button>
    );
  }
  const name = session.user.name;
  const onLogout = () => {
    logout();
    queryClient.clear();
    setOpen(false);
    toast("로그아웃했어요");
    router.push("/");
  };
  return (
    <div ref={ref} className="relative ml-auto sm:ml-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="header-user"
        className="inline-flex items-center gap-2 min-h-11 text-sm font-semibold rounded-btn px-1 hover:text-ink"
      >
        {admin ? (
          <Badge tone="dark" className="font-semibold">
            ADMIN
          </Badge>
        ) : (
          <>
            <span
              aria-hidden="true"
              className="size-8 rounded-full bg-ink text-white inline-flex items-center justify-center text-[13px]"
            >
              {name.slice(0, 1)}
            </span>
            <span data-testid="header-user-name">{name}</span>
          </>
        )}
        <ChevronDownIcon size={16} className={cn("text-ink-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div
          role="menu"
          data-testid="header-menu"
          className="absolute right-0 top-full mt-1 z-30 min-w-40 rounded-tile border border-line bg-white shadow-float py-1.5 text-sm"
        >
          <p className="px-4 py-2 text-[13px] text-ink-muted truncate">{session.user.email}</p>
          <Link
            role="menuitem"
            href="/me/reservations"
            prefetch={false}
            className="block px-4 py-2.5 font-semibold hover:bg-fill"
            onClick={() => setOpen(false)}
            data-testid="header-my"
          >
            내 예매
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={onLogout}
            className="block w-full text-left px-4 py-2.5 font-semibold hover:bg-fill"
            data-testid="header-logout"
          >
            로그아웃
          </button>
        </div>
      )}
    </div>
  );
}
