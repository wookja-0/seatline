import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GradeRateBars } from "@/components/admin/grade-rate-bars";
import { HourlyBarChart } from "@/components/admin/hourly-bar-chart";
import { ShowSalesTable } from "@/components/admin/show-sales-table";
import type { SalesReport } from "@/lib/types";

afterEach(cleanup);

const empty: SalesReport = {
  asOf: "2026-12-19T17:00:00+09:00",
  sold: 0,
  capacity: 2000,
  soldRate: 0,
  revenue: 0,
  payment: { attempts: 0, completed: 0, declined: 0, abandoned: 0, successRate: 0 },
  grades: [
    { grade: "VIP", sold: 0, capacity: 252, rate: 0 },
    { grade: "R", sold: 0, capacity: 336, rate: 0 },
    { grade: "S", sold: 0, capacity: 1412, rate: 0 },
  ],
  shows: [
    {
      showId: "s1",
      startsAt: "2027-01-16T19:30:00+09:00",
      sold: 0,
      left: 1000,
      rate: 0,
      revenue: 0,
      paymentFailures: 0,
    },
  ],
};

describe("판매 현황 컴포넌트(0건)", () => {
  it("시간대 차트: 빈 배열·전부 0건이면 안내 문구", () => {
    render(<HourlyBarChart buckets={[]} />);
    expect(screen.getByText("아직 예매가 없어요")).toBeTruthy();
    cleanup();
    render(<HourlyBarChart buckets={[{ hour: "20", count: 0 }]} />);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("시간대 차트: 최댓값 막대 하나만 brand", () => {
    const { container } = render(
      <HourlyBarChart
        buckets={[
          { hour: "20", count: 412 },
          { hour: "21", count: 233 },
        ]}
      />,
    );
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("20시 412매");
    expect(container.querySelectorAll(".bg-brand")).toHaveLength(1);
  });

  it("등급별·회차별: 0건 표기", () => {
    render(<GradeRateBars grades={empty.grades} />);
    expect(screen.getByTestId("grade-rate-VIP").textContent).toContain("0 / 252 · 0.0%");
    render(<ShowSalesTable report={empty} />);
    expect(screen.getByTestId("show-sales-s1").textContent).toContain("2027.01.16(토) 19:30");
    expect(screen.getByText("합계").closest("tr")!.textContent).toContain("1,000");
  });
});
