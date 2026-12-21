"use client";
import { useSyncExternalStore } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { BellIcon } from "@/components/ui/icons";
import { dday, shortDateTime } from "@/lib/format";
import type { EventItem } from "@/lib/types";

const listeners = new Set<() => void>();
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

// 알림 토글은 로컬 상태(localStorage), 서버 API 없음
export function UpcomingOpenCard({ e }: { e: EventItem }) {
  const key = `seatline.alert.${e.id}`;
  const on = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key) === "1",
    () => false,
  );
  const toggle = () => {
    if (on) localStorage.removeItem(key);
    else localStorage.setItem(key, "1");
    listeners.forEach((l) => l());
  };
  return (
    <div className="flex gap-4 items-center bg-white border border-line rounded-tile p-4">
      <div className="flex-none size-16 rounded-[14px] bg-brand-soft text-brand-strong flex flex-col items-center justify-center">
        <span className="text-[11px] font-bold">오픈까지</span>
        <span className="text-xl font-extrabold num leading-[1.15] tracking-title">{dday(e.openAt)}</span>
      </div>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <span className="text-base font-bold truncate">{e.title}</span>
        <span className="text-sm text-ink-muted num">{shortDateTime(e.openAt)} 오픈</span>
      </div>
      <IconButton
        size={44}
        pressed={on}
        onClick={toggle}
        aria-label={`${e.title} 오픈 알림 ${on ? "해제" : "받기"}`}
        data-testid={`open-alert-${e.id}`}
      >
        <BellIcon />
      </IconButton>
    </div>
  );
}
