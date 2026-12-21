"use client";
import { useToast } from "@/lib/toast";
import { CheckIcon } from "./icons";

export function Toaster() {
  const t = useToast();
  return (
    <div aria-live="polite" className="fixed inset-x-0 bottom-6 z-50 flex justify-center pointer-events-none px-4">
      {t && (
        <div
          key={t.id}
          role="status"
          data-testid="toast"
          className="pointer-events-auto bg-ink text-white rounded-btn px-4 py-3 text-sm font-semibold shadow-float inline-flex items-center gap-2.5"
        >
          {t.tone === "success" && <CheckIcon className="text-success-dot" />}
          {t.message}
        </div>
      )}
    </div>
  );
}
