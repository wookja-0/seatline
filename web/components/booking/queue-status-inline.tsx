"use client";
import { useQuery } from "@tanstack/react-query";
import { UsersIcon } from "@/components/ui/icons";
import { api } from "@/lib/api";
import { count } from "@/lib/format";

interface Stats {
  waiting: number;
  etaSeconds: number;
}

// 대기열(queue) 서비스가 없거나 오류면 숨긴다
export function QueueStatusInline({ showId }: { showId: string }) {
  const q = useQuery({
    queryKey: ["queue-stats", showId],
    queryFn: () => api<Stats>(`/api/queue/${showId}/stats`),
    refetchInterval: 10_000,
    retry: false,
  });
  if (!q.data) return null;
  const { waiting, etaSeconds } = q.data;
  return (
    <div
      className="flex items-center gap-3 rounded-btn bg-surface px-4 py-3.5 text-sm text-ink-muted"
      data-testid="queue-status"
    >
      <UsersIcon className="flex-none" />
      {waiting === 0 ? (
        <span>
          지금 대기 <b className="text-ink">0명</b> · <b className="text-ink">바로 입장</b>
        </span>
      ) : (
        <span>
          지금 대기 <b className="text-ink num">{count(waiting)}명</b> · 예상{" "}
          <b className="text-ink num">약 {count(Math.ceil(etaSeconds))}초</b>
        </span>
      )}
    </div>
  );
}
