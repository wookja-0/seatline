// 모든 시각은 KST(+09:00) RFC3339로 내보낸다(docs/conventions.md).
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function toKst(d: Date): string {
  const k = new Date(d.getTime() + KST_OFFSET_MS);
  return k.toISOString().replace(/\.\d{3}Z$/, '+09:00');
}

export function nowKst(): string {
  return toKst(new Date());
}
