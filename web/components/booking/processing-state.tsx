"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

// /payments/success · /payments/fail 본문. 10초가 지나면 안내와 결과 화면 버튼.
export function ProcessingState({ title, body, resultHref }: { title: string; body: string; resultHref?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 10_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <main className="flex-1 w-full px-6 pb-[72px]">
      <div
        data-testid="processing"
        aria-busy="true"
        className="max-w-[560px] mx-auto pt-24 flex flex-col items-center gap-5 text-center"
      >
        <Spinner size={48} />
        <h1 className="text-[22px] font-extrabold tracking-title">{title}</h1>
        <p className="text-[15px] text-ink-muted">{body}</p>
        {slow && resultHref && (
          <div data-testid="processing-slow" className="flex flex-col items-center gap-3 pt-4">
            <p className="text-sm text-ink-muted">
              평소보다 오래 걸리고 있어요. 창을 닫아도 결제 결과는 그대로 처리돼요.
            </p>
            <Button variant="outline" size="md" href={resultHref} data-testid="processing-goto-result">
              결과 화면으로 이동
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
