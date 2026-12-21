"use client";
// fetch 래퍼 + 오류 코드 처리(docs/web.md "오류 처리 UX"). 브라우저는 같은 origin의 /api/... 를 직접 부른다.
import { getSession, loginHref, setSession } from "./auth";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

interface Options {
  method?: string;
  body?: unknown;
  auth?: boolean;
  headers?: Record<string, string>;
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", ...opts.headers };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const session = getSession();
  if (session) headers.Authorization = `Bearer ${session.token}`;
  else if (opts.auth) {
    redirectToLogin();
    throw new ApiError(401, "UNAUTHENTICATED", "로그인이 필요해요.");
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "NETWORK", "네트워크 연결을 확인해 주세요.");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (res.ok) return body as T;

  const err = (body as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)
    ?.error;
  const code =
    err?.code ?? (res.status === 429 ? "RATE_LIMITED" : res.status >= 500 ? "INTERNAL" : `HTTP_${res.status}`);
  const retry = Number(res.headers.get("Retry-After") ?? "") || undefined;
  const e = new ApiError(res.status, code, err?.message ?? "잠시 문제가 생겼어요.", err?.details ?? {}, retry);
  // 401(만료·무효 토큰), 또는 토큰 없이 Gateway가 막은 403 → 로그인으로
  if (res.status === 401 && code !== "INVALID_CREDENTIALS") {
    setSession(null);
    redirectToLogin();
  } else if (res.status === 403 && !session && opts.auth) {
    redirectToLogin();
  }
  throw e;
}

function redirectToLogin() {
  if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    window.location.assign(loginHref());
  }
}
