"use client";
import { Button } from "./button";
import { Card } from "./card";
import { LockIcon, SearchXIcon, TriangleAlertIcon } from "./icons";

const KINDS = {
  404: {
    icon: <SearchXIcon />,
    title: "페이지를 찾을 수 없어요",
    body: "주소가 바뀌었거나 없어진 페이지예요. 공연 목록에서 다시 찾아 주세요.",
  },
  403: {
    icon: <LockIcon />,
    title: "볼 수 없는 페이지예요",
    body: "이 페이지를 볼 권한이 없어요. 다른 계정으로 로그인했는지 확인해 주세요.",
  },
  500: {
    icon: <TriangleAlertIcon />,
    title: "잠시 문제가 생겼어요",
    body: "잠시 후 다시 시도해 주세요. 결제나 예매가 진행 중이었다면 내 예매에서 상태를 확인할 수 있어요.",
  },
} as const;

export function ErrorState({ kind, onRetry }: { kind: 404 | 403 | 500; onRetry?: () => void }) {
  const k = KINDS[kind];
  return (
    <Card
      data-testid="error-page"
      className="w-full max-w-[480px] mx-auto mt-16 p-10 flex flex-col items-center gap-3 text-center"
    >
      <span className="size-16 rounded-full bg-fill text-ink-muted grid place-items-center">{k.icon}</span>
      <p data-testid="error-code" className="text-[13px] font-bold text-ink-muted num">
        {kind === 500 ? "500" : kind}
      </p>
      <h1 className="text-2xl font-extrabold tracking-title">{k.title}</h1>
      <p className="text-[15px] text-ink-muted max-w-[360px] leading-relaxed break-keep">{k.body}</p>
      <div className="flex gap-2 pt-2">
        {kind === 500 && (
          <Button variant="outline" size="lg" onClick={onRetry} data-testid="error-retry">
            다시 시도
          </Button>
        )}
        <Button variant="dark" size="lg" href="/" data-testid="error-home">
          공연 목록으로
        </Button>
      </div>
    </Card>
  );
}
