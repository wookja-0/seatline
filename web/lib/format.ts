// web/lib/format.ts 로 복사한다. 화면의 숫자·시간 표기는 전부 이 함수로만 만든다.
const TZ = "Asia/Seoul";
const DOW = ["일", "월", "화", "수", "목", "금", "토"];

function kstParts(iso: string): Record<string, string> {
  const d = new Date(iso);
  const p: Record<string, string> = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  const dow = DOW[new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay()];
  return { ...p, dow };
}

/** 198000 → "198,000원" */
export const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** 1284 → "1,284" */
export const count = (n: number) => n.toLocaleString("ko-KR");

/** → "2027.01.16(토) 19:30" */
export function dateTime(iso: string) {
  const p = kstParts(iso);
  return `${p.year}.${p.month}.${p.day}(${p.dow}) ${p.hour}:${p.minute}`;
}

/** → "01.16(토) 19:30" (연도 생략, 티켓·카드용) */
export function shortDateTime(iso: string) {
  const p = kstParts(iso);
  return `${p.month}.${p.day}(${p.dow}) ${p.hour}:${p.minute}`;
}

/** → "2027.01.16 – 01.17" (같은 해면 둘째 날짜의 연도 생략) */
export function dateRange(fromIso: string, toIso: string) {
  const a = kstParts(fromIso), b = kstParts(toIso);
  if (a.year === b.year && a.month === b.month && a.day === b.day) return `${a.year}.${a.month}.${a.day}`;
  return a.year === b.year
    ? `${a.year}.${a.month}.${a.day} – ${b.month}.${b.day}`
    : `${a.year}.${a.month}.${a.day} – ${b.year}.${b.month}.${b.day}`;
}

/** → "20:00:14" (갱신 시각 등) */
export function clockKST(iso: string) {
  const p = kstParts(iso);
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** 남은 초 → "4:32" (모든 카운트다운 공통, 분은 0 채움 없음) */
export function countdown(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 공연일까지 남은 날 → "D-7", 당일 "D-DAY" (KST 자정 기준) */
export function dday(targetIso: string, nowIso = new Date().toISOString()) {
  const day = (iso: string) => {
    const p = kstParts(iso);
    return Date.UTC(+p.year, +p.month - 1, +p.day);
  };
  const diff = Math.round((day(targetIso) - day(nowIso)) / 86_400_000);
  return diff <= 0 ? "D-DAY" : `D-${diff}`;
}

/** 비율(0~1) → "57.4%" (소수 첫째 자리) */
// 0.4315 * 100 = 43.149999… 처럼 부동소수 오차로 내림되지 않게 아주 작은 값을 더해 반올림한다
export const percent = (rate: number) => `${(Math.round(rate * 1000 + 1e-6) / 10).toFixed(1)}%`;
