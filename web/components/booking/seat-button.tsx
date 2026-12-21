import { cn } from "@/lib/cn";
import { gradeSeat, type Grade } from "@/lib/status";

export type SeatUiState = "open" | "picked" | "held" | "sold";
const STATE_LABEL: Record<SeatUiState, string> = {
  open: "선택 가능",
  picked: "선택함",
  held: "선점 중",
  sold: "판매 완료",
};

export function SeatButton({
  zone,
  row,
  no,
  grade,
  state,
  onToggle,
}: {
  zone: string;
  row: string;
  no: number;
  grade: Grade;
  state: SeatUiState;
  onToggle: () => void;
}) {
  const zoneLabel = zone === "2F" ? "2층" : `${zone}구역`;
  return (
    <button
      type="button"
      data-testid={`seat-${zone}-${row}-${no}`}
      data-state={state}
      aria-label={`${zoneLabel} ${row}열 ${no}번 ${grade}석 ${STATE_LABEL[state]}`}
      aria-pressed={state === "picked"}
      disabled={state === "held" || state === "sold"}
      onClick={onToggle}
      className={cn(
        "size-9 flex-none rounded-[9px_9px_6px_6px] text-xs font-bold num border-[1.5px] transition-colors",
        state === "open" && gradeSeat[grade],
        state === "picked" && "bg-brand border-brand text-white ring-[3px] ring-brand-ring",
        state === "held" && "bg-seat-held border-seat-held text-seat-held-ink cursor-not-allowed",
        state === "sold" && "bg-seat-sold border-seat-sold text-white cursor-not-allowed",
      )}
    >
      {state === "sold" ? "" : no}
    </button>
  );
}
