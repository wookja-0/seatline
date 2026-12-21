import type { Reservation } from "./types";

type Seat = Reservation["seats"][number];
export const zoneName = (z: string) => (z === "2F" ? "2층" : `1층 ${z}구역`);

/** "1층 B구역 D열 8번, 9번" (같은 구역·열이면 번호만 이어 쓴다) */
export function seatsLong(seats: Seat[]) {
  const groups = new Map<string, number[]>();
  for (const s of seats)
    groups.set(`${zoneName(s.zone)} ${s.row}열`, [...(groups.get(`${zoneName(s.zone)} ${s.row}열`) ?? []), s.no]);
  return [...groups].map(([k, nos]) => `${k} ${nos.map((n) => `${n}번`).join(", ")}`).join(" · ");
}

/** "1층 B구역 D8, D9" */
export function seatsShort(seats: Seat[]) {
  const groups = new Map<string, string[]>();
  for (const s of seats) groups.set(zoneName(s.zone), [...(groups.get(zoneName(s.zone)) ?? []), `${s.row}${s.no}`]);
  return [...groups].map(([z, list]) => `${z} ${list.join(", ")}`).join(" · ");
}

/** "R석 2매" / "VIP석 1매, R석 1매" */
export function gradeCount(seats: Seat[]) {
  const c = new Map<string, number>();
  for (const s of seats) c.set(s.grade, (c.get(s.grade) ?? 0) + 1);
  return [...c].map(([g, n]) => `${g}석 ${n}매`).join(", ");
}
