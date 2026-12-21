"use client";
// 전역 토스트: 동시에 하나만(새 토스트가 이전 것을 바꾼다), 3초 후 사라짐
import { useSyncExternalStore } from "react";

export interface ToastItem {
  id: number;
  message: string;
  tone: "default" | "success";
}
let item: ToastItem | null = null;
let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(message: string, tone: ToastItem["tone"] = "default") {
  item = { id: ++seq, message, tone };
  clearTimeout(timer);
  timer = setTimeout(() => {
    item = null;
    emit();
  }, 3000);
  emit();
}

export function useToast() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => item,
    () => null,
  );
}
