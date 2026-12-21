"use client";
import { useEffect, useState } from "react";

/** 목표 시각까지 남은 초(1초마다 갱신, 0 아래로 내려가지 않음) */
export function useCountdown(targetIso: string | undefined | null): number {
  const calc = () => (targetIso ? Math.max(0, Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    const tick = () =>
      setLeft(targetIso ? Math.max(0, Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000)) : 0);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [targetIso]);
  return left;
}

/** 지금 시각(초 단위로 갱신) — 여러 카드의 카운트다운용 */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
