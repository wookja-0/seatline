// 상태 → 표기(라벨·색) 매핑. 여기서만 정의한다.
export type Tone = "success" | "warning" | "neutral" | "outline" | "dark";

export function eventStatus(status: string, openAt: string): { label: string; tone: Tone } {
  if (status === "OPEN") return { label: "예매중", tone: "success" };
  if (status === "SOLDOUT") return { label: "매진", tone: "outline" };
  return { label: `${openLabel(openAt)} 오픈`, tone: "dark" };
}

// "12.20 20:00" (KST)
export function openLabel(iso: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.month}.${p.day} ${p.hour}:${p.minute}`;
}

export const GRADES = ["VIP", "R", "S"] as const;
export type Grade = (typeof GRADES)[number];

// Tailwind는 조합한 클래스 이름을 못 찾으므로 완성된 문자열 맵으로 둔다.
export const gradeText: Record<Grade, string> = { VIP: "text-grade-vip", R: "text-grade-r", S: "text-grade-s" };
export const gradeFill: Record<Grade, string> = { VIP: "bg-grade-vip", R: "bg-grade-r", S: "bg-grade-s" };
export const gradeSwatch: Record<Grade, string> = {
  VIP: "bg-grade-vip-soft border-grade-vip",
  R: "bg-grade-r-soft border-grade-r",
  S: "bg-grade-s-soft border-grade-s",
};
export const gradeSeat: Record<Grade, string> = {
  VIP: "bg-grade-vip-soft border-grade-vip text-grade-vip hover:bg-grade-vip/20",
  R: "bg-grade-r-soft border-grade-r text-grade-r hover:bg-grade-r/20",
  S: "bg-grade-s-soft border-grade-s text-grade-s hover:bg-grade-s/20",
};

// 포스터 글자색: 밝은 배경이면 ink, 어두우면 흰색
export function posterInk(bg: string) {
  const h = bg.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? "#101318" : "#FFFFFF";
}

// 예약 상태 → 라벨·tone·보조 문구
export function reservationStatus(
  status: string,
  reason: string | null,
  confirming = false,
): { label: string; tone: Tone; sub?: string } {
  if (status === "CONFIRMED") return { label: "예매 확정", tone: "success" };
  if (status === "HELD")
    return confirming ? { label: "승인 확인 중", tone: "warning" } : { label: "결제 대기", tone: "warning" };
  switch (reason) {
    case "PAYMENT_FAILED":
      return { label: "취소됨", tone: "neutral", sub: "결제 3회 실패" };
    case "EXPIRED":
      return { label: "만료", tone: "neutral", sub: "선점 시간 초과" };
    case "USER_CANCELED":
      return { label: "취소됨", tone: "neutral", sub: "선점 취소" };
    case "REFUNDED":
      return { label: "취소됨", tone: "neutral", sub: "환불 완료" };
    default:
      return { label: "취소됨", tone: "neutral" };
  }
}

export const METHOD_LABEL: Record<string, string> = {
  card: "테스트 카드 •••• 0000 (MockPay)",
  easy: "테스트 간편결제 (MockPay)",
  bank: "테스트 계좌이체 (MockPay)",
};
