import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { posterInk } from "@/lib/status";

type Motif = "rings" | "stripes" | "sun" | "strings" | "arch";

// 카드 크기 포스터의 모티프별 장식 도형 2개
const MOTIFS: Record<Motif, [CSSProperties, CSSProperties]> = {
  rings: [
    {
      right: -70,
      top: -70,
      width: 240,
      height: 240,
      borderRadius: "50%",
      border: "2px solid currentColor",
      opacity: 0.25,
    },
    {
      right: -20,
      top: -20,
      width: 140,
      height: 140,
      borderRadius: "50%",
      border: "2px solid currentColor",
      opacity: 0.35,
    },
  ],
  stripes: [
    {
      inset: "0 0 45% 0",
      background: "repeating-linear-gradient(135deg, currentColor 0 2px, transparent 2px 14px)",
      opacity: 0.18,
    },
    { right: 20, top: 20, width: 48, height: 48, borderRadius: 12, background: "currentColor", opacity: 0.85 },
  ],
  sun: [
    {
      left: "50%",
      top: "26%",
      width: 220,
      height: 220,
      margin: "-110px 0 0 -110px",
      borderRadius: "50%",
      background: "var(--color-amber)",
    },
    { left: 0, right: 0, top: "44%", height: 3, background: "currentColor", opacity: 0.5 },
  ],
  strings: [
    {
      inset: "0 0 40% 0",
      background: "repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 22px)",
      opacity: 0.22,
    },
    { left: 24, top: 24, width: 56, height: 56, borderRadius: "50%", background: "var(--color-brand)" },
  ],
  arch: [
    {
      left: "50%",
      top: 28,
      width: 150,
      height: 190,
      marginLeft: -75,
      borderRadius: "75px 75px 0 0",
      background: "currentColor",
      opacity: 0.14,
    },
    {
      left: "50%",
      top: 68,
      width: 90,
      height: 150,
      marginLeft: -45,
      borderRadius: "45px 45px 0 0",
      border: "2px solid currentColor",
      opacity: 0.4,
    },
  ],
};

// hero·detail의 rings: 가운데 동심원 + brand 원
function BigRings({ size }: { size: "hero" | "detail" }) {
  const top = size === "hero" ? "42%" : "38%";
  const rings =
    size === "hero"
      ? [
          [520, 0.16],
          [380, 0.22],
          [240, 0.3],
        ]
      : [
          [340, 0.18],
          [220, 0.28],
        ];
  const dot = size === "hero" ? 96 : 72;
  return (
    <>
      {rings.map(([d, o]) => (
        <div
          key={d}
          className="absolute rounded-full"
          style={{
            left: "50%",
            top,
            width: d,
            height: d,
            margin: `-${d / 2}px 0 0 -${d / 2}px`,
            border: `1.5px solid rgba(255,255,255,${o})`,
          }}
        />
      ))}
      <div
        className="absolute rounded-full bg-brand"
        style={{ left: "50%", top, width: dot, height: dot, margin: `-${dot / 2}px 0 0 -${dot / 2}px` }}
      />
    </>
  );
}

export function Poster({
  color,
  motif,
  titleEn,
  badge,
  size = "card",
  year,
  soldOut,
  className,
}: {
  color: string;
  motif: Motif;
  titleEn: string;
  badge?: ReactNode;
  size?: "card" | "detail" | "hero" | "mini";
  year?: string;
  soldOut?: boolean;
  className?: string;
}) {
  const ink = posterInk(color);
  const big = size === "hero" || size === "detail";
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative overflow-hidden flex flex-col items-start",
        size === "card" && "aspect-[3/4] rounded-tile p-[18px] justify-between",
        size === "detail" && "aspect-[3/4] w-[280px] rounded-card p-6 justify-end gap-2",
        size === "hero" && "min-h-[420px] p-9 justify-end gap-2.5",
        size === "mini" && "w-16 h-[84px] rounded-btn p-2 justify-end",
        soldOut && "grayscale-[0.4]",
        className,
      )}
      style={{ background: color, color: ink }}
    >
      {size === "mini" ? (
        motif === "rings" ? (
          <>
            <div
              className="absolute rounded-full"
              style={{
                left: "50%",
                top: "42%",
                width: 96,
                height: 96,
                margin: "-48px 0 0 -48px",
                border: "1px solid rgba(255,255,255,0.3)",
              }}
            />
            <div
              className="absolute rounded-full bg-brand"
              style={{ left: "50%", top: "42%", width: 22, height: 22, margin: "-11px 0 0 -11px" }}
            />
          </>
        ) : (
          <div
            className="absolute inset-0"
            style={{ ...MOTIFS[motif][0], transform: "scale(0.3)", transformOrigin: "top right" }}
          />
        )
      ) : big && motif === "rings" ? (
        <BigRings size={size as "hero" | "detail"} />
      ) : (
        <>
          <div className="absolute" style={MOTIFS[motif][0]} />
          <div className="absolute" style={MOTIFS[motif][1]} />
        </>
      )}
      {size === "card" && (badge ?? <span />)}
      {big && year && (
        <span className={cn("relative font-bold tracking-[0.2em]", size === "hero" ? "text-[13px]" : "text-xs")}>
          LIVE {year}
        </span>
      )}
      {size !== "mini" && (
        <span
          className={cn(
            "relative font-extrabold tracking-title whitespace-pre-line",
            size === "card" && "text-[clamp(18px,4.6vw,26px)] leading-[1.05]",
            size === "detail" && "text-[32px] leading-none",
            size === "hero" && "text-[44px] leading-none",
          )}
        >
          {titleEn}
        </span>
      )}
    </div>
  );
}

export function PosterBadge({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={cn(
        "relative text-xs font-bold px-[9px] py-[5px] rounded-lg",
        status === "OPEN" && "bg-white text-success",
        status === "SOON" && "bg-ink text-white",
        status === "SOLDOUT" && "bg-white text-ink-muted",
      )}
    >
      {label}
    </span>
  );
}
