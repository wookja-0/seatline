"use client";
// flow 헤더의 BookingStepper 상태를 페이지가 정한다(결과 화면처럼 상태에 따라 바뀌는 경우)
import { useSyncExternalStore } from "react";

export interface StepperState {
  current?: 1 | 2 | 3 | 4;
  completed?: boolean;
  failure?: { step: number; label: string };
  hidden?: boolean;
}
let state: StepperState | null = null;
const ls = new Set<() => void>();
export function setStepper(s: StepperState | null) {
  if (JSON.stringify(s) === JSON.stringify(state)) return;
  state = s;
  ls.forEach((l) => l());
}
export function useStepper() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => state,
    () => null,
  );
}
