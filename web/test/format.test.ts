import { describe, expect, it } from "vitest";
import { count, countdown, dateRange, dateTime, dday, shortDateTime, won } from "@/lib/format";
import { eventStatus, posterInk } from "@/lib/status";

describe("format (SV4 표기)", () => {
  it("금액·숫자", () => {
    expect(won(198000)).toBe("198,000원");
    expect(count(1284)).toBe("1,284");
  });
  it("KST 날짜", () => {
    expect(dateTime("2027-01-16T19:30:00+09:00")).toBe("2027.01.16(토) 19:30");
    expect(shortDateTime("2027-01-17T17:00:00+09:00")).toBe("01.17(일) 17:00");
    expect(dateRange("2027-01-16T00:00:00+09:00", "2027-01-17T00:00:00+09:00")).toBe("2027.01.16 – 01.17");
    expect(dateRange("2027-01-01T00:00:00+09:00", "2027-01-01T00:00:00+09:00")).toBe("2027.01.01");
  });
  it("카운트다운·D-day", () => {
    expect(countdown(272)).toBe("4:32");
    expect(countdown(-3)).toBe("0:00");
    expect(dday("2026-12-25T20:00:00+09:00", "2026-12-18T10:00:00+09:00")).toBe("D-7");
  });
});

describe("상태 표기", () => {
  it("공연 상태 라벨", () => {
    expect(eventStatus("OPEN", "")).toEqual({ label: "예매중", tone: "success" });
    expect(eventStatus("SOLDOUT", "")).toEqual({ label: "매진", tone: "outline" });
    expect(eventStatus("SOON", "2026-12-20T20:00:00+09:00")).toEqual({ label: "12.20 20:00 오픈", tone: "dark" });
  });
  it("포스터 글자색", () => {
    expect(posterInk("#1B2559")).toBe("#FFFFFF");
    expect(posterInk("#FEC84B")).toBe("#101318");
    expect(posterInk("#EDE7DA")).toBe("#101318");
    expect(posterInk("#D92D20")).toBe("#FFFFFF");
  });
});
