"use client";
// 로그인 상태: 메모리 + sessionStorage(탭 단위, docs/security.md). 리프레시 토큰 없음.
import { useSyncExternalStore } from "react";
import type { User } from "./types";

export interface Session {
  token: string;
  expiresAt: string;
  user: User;
}

const KEY = "seatline.session";
let current: Session | null | undefined;
const listeners = new Set<() => void>();

function read(): Session | null {
  if (current !== undefined) return current;
  if (typeof window === "undefined") return null;
  try {
    const s = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Session | null;
    current = s && new Date(s.expiresAt).getTime() > Date.now() ? s : null;
  } catch {
    current = null;
  }
  return current;
}

export function getSession(): Session | null {
  return read();
}

export function setSession(s: Session | null) {
  current = s;
  if (s) loggedOut = false;
  if (s) window.sessionStorage.setItem(KEY, JSON.stringify(s));
  else window.sessionStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

// 로그아웃 직후에는 로그인 필요 화면의 가드가 /login 대신 홈으로 보낸다(다시 로그인하면 풀림)
let loggedOut = false;

/** 로그인이 필요한 화면에서 세션이 없을 때 갈 곳: 보통은 로그인, 방금 로그아웃했으면 홈 */
export function guardHref(next?: string) {
  return loggedOut ? "/" : loginHref(next);
}

/** 로그아웃: 세션과 이 탭의 입장 토큰을 지운다(리프레시 토큰이 없어 서버 호출은 없다, docs/security.md) */
export function logout() {
  loggedOut = true;
  for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
    const k = window.sessionStorage.key(i);
    if (k?.startsWith("seatline.admission.")) window.sessionStorage.removeItem(k);
  }
  setSession(null);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** 서버 렌더에서는 null, 하이드레이션 뒤 실제 세션 */
export function useSession(): Session | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

/** 하이드레이션이 끝났는지(로그인 여부 판단 전에 깜빡임 방지) */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

export function loginHref(next?: string) {
  const n = next ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "/");
  return `/login?next=${encodeURIComponent(n)}`;
}
