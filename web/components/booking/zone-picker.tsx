import { cn } from "@/lib/cn";
import { count } from "@/lib/format";
import type { SeatMapData } from "@/lib/types";

const LABEL: Record<string, string> = { A: "A구역", B: "B구역", C: "C구역", "2F": "2층" };

export function ZonePicker({
  zones,
  zone,
  onPick,
}: {
  zones: SeatMapData["zones"];
  zone: string;
  onPick: (z: string) => void;
}) {
  const btn = (id: string, wide?: boolean) => {
    const z = zones.find((x) => x.id === id);
    const on = zone === id;
    return (
      <button
        key={id}
        type="button"
        aria-pressed={on}
        onClick={() => onPick(id)}
        data-testid={`zone-${id}`}
        className={cn(
          "rounded-btn-sm text-[13px] font-extrabold border transition-colors",
          wide ? "h-10 flex items-center justify-center gap-2" : "h-14 flex flex-col items-center justify-center",
          on ? "bg-ink text-white border-ink" : "bg-surface border-line-strong hover:bg-fill",
        )}
      >
        {LABEL[id]}
        <span className="text-[11px] font-semibold opacity-80 num">{count(z?.left ?? 0)}석</span>
      </button>
    );
  };
  const cur = zones.find((z) => z.id === zone);
  return (
    <>
      <div role="group" aria-label="구역 선택" className="flex-none w-[240px] flex flex-col gap-1.5">
        <div
          aria-hidden="true"
          className="h-[22px] rounded-b-[14px] bg-ink text-white text-[11px] font-bold tracking-[0.3em] grid place-items-center"
        >
          STAGE
        </div>
        <div className="grid grid-cols-3 gap-1.5">{["A", "B", "C"].map((id) => btn(id))}</div>
        {btn("2F", true)}
      </div>
      <div className="flex-[1_1_260px] flex flex-col gap-1.5">
        <span className="text-[13px] font-bold text-ink-muted">선택한 구역</span>
        <b className="text-[22px] tracking-title">{cur?.name ?? ""}</b>
        <span className="text-sm text-ink-muted">
          구역을 누르면 아래 배치도가 바뀌어요. 앞줄 A–C는 VIP, D–G는 R, H–J는 S석이에요.
        </span>
      </div>
    </>
  );
}
