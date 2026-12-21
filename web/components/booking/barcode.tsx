// 예매번호 해시로 막대 폭(1–3px)을 정하는 장식 바코드. 같은 번호면 같은 모양.
export function Barcode({ value }: { value: string }) {
  let h = 2166136261;
  const widths: number[] = [];
  for (let i = 0; i < 40; i++) {
    h ^= value.charCodeAt(i % value.length) + i;
    h = Math.imul(h, 16777619) >>> 0;
    widths.push(1 + (h % 3));
  }
  return (
    <div aria-hidden="true" className="h-[72px] flex items-stretch gap-[2px]">
      {widths.map((w, i) => (
        <span key={i} className="bg-ink" style={{ width: w }} />
      ))}
    </div>
  );
}
