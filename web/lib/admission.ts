"use client";
// 입장 토큰(queue 발급)은 탭 단위로 회차마다 둔다. 가장 마지막에 받은 것만 유효(docs/security.md).
export interface Admission {
  token: string;
  expiresAt: string;
}
const key = (showId: string) => `seatline.admission.${showId}`;

export function getAdmission(showId: string): Admission | null {
  if (typeof window === "undefined") return null;
  try {
    const a = JSON.parse(sessionStorage.getItem(key(showId)) ?? "null") as Admission | null;
    return a && new Date(a.expiresAt).getTime() > Date.now() ? a : null;
  } catch {
    return null;
  }
}
export function setAdmission(showId: string, a: Admission) {
  sessionStorage.setItem(key(showId), JSON.stringify(a));
}
export function clearAdmission(showId: string) {
  sessionStorage.removeItem(key(showId));
}
