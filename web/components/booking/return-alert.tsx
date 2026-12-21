import { InlineAlert } from "@/components/ui/inline-alert";

// 결제창·승인 실패로 돌아온 경우(?failed=) 사유와 남은 시도 횟수
export function ReturnAlert({ code, remaining }: { code: string; remaining: number }) {
  const left = `남은 시도 ${remaining}회`;
  const m: Record<string, [string, string]> = {
    CARD_DECLINED: [
      "카드가 거절됐어요",
      `다른 결제 수단으로 다시 시도해 주세요. ${left} · 3회 실패하면 좌석 선점이 풀려요.`,
    ],
    LIMIT_EXCEEDED: [
      "카드 한도를 넘었어요",
      `다른 결제 수단으로 다시 시도해 주세요. ${left} · 3회 실패하면 좌석 선점이 풀려요.`,
    ],
    USER_CANCELED: ["결제를 취소했어요", "좌석은 아직 선점돼 있어요. 선점 시간 안에 다시 결제할 수 있어요."],
    HOLD_EXPIRED: ["선점 시간이 지나 결제하지 않았어요", "청구된 금액은 없어요. 좌석을 다시 골라 주세요."],
    EXPIRED: ["선점 시간이 지나 결제하지 않았어요", "청구된 금액은 없어요. 좌석을 다시 골라 주세요."],
    SESSION_EXPIRED: ["선점 시간이 지나 결제하지 않았어요", "청구된 금액은 없어요. 좌석을 다시 골라 주세요."],
    CONFIRM_FAILED: ["결제 승인에 실패했어요", `잠시 후 다시 시도해 주세요. ${left}`],
    AMOUNT_MISMATCH: ["결제 정보가 올바르지 않아요", "결제 수단을 다시 골라 주세요."],
  };
  const [title, body] = m[code] ?? ["결제가 완료되지 않았어요", "잠시 후 다시 시도해 주세요."];
  return (
    <InlineAlert tone="error" title={title} data-testid="checkout-alert">
      {body}
    </InlineAlert>
  );
}
