import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SeatButton } from "@/components/booking/seat-button";

describe("SeatButton", () => {
  it("선택 가능 좌석은 testid·aria-label, 클릭", () => {
    const fn = vi.fn();
    render(<SeatButton zone="B" row="D" no={9} grade="R" state="open" onToggle={fn} />);
    const b = screen.getByTestId("seat-B-D-9");
    expect(b.getAttribute("aria-label")).toBe("B구역 D열 9번 R석 선택 가능");
    fireEvent.click(b);
    expect(fn).toHaveBeenCalled();
  });
  it("판매 완료는 번호 숨김·비활성", () => {
    render(<SeatButton zone="2F" row="A" no={1} grade="S" state="sold" onToggle={() => {}} />);
    const b = screen.getByTestId("seat-2F-A-1") as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.textContent).toBe("");
  });
});
