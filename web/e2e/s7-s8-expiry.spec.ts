import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signup } from "./helpers";
import { holdAs, RUN, seatState, shot, watch } from "./helpers-capture";
import { openPg } from "./helpers-booking";

// reservation HOLD_TTL=30s, expiry-worker EXPIRY_INTERVAL=5s (make deploy OVERRIDES=test) 환경에서만 의미가 있다.
// E2E_SHORT_HOLD=1 로 켠다.
test.describe("선점 만료 (HOLD_TTL=30s)", () => {
  test.skip(!process.env.E2E_SHORT_HOLD, "E2E_SHORT_HOLD=1 일 때만");
  const note = (k: string, v: unknown) => {
    if (!RUN) return;
    fs.mkdirSync(RUN, { recursive: true });
    fs.appendFileSync(path.join(RUN, "notes.jsonl"), JSON.stringify({ k, v }) + "\n");
  };

  // make deploy OVERRIDES=test SVC=reservation,expiry-worker,payment,web 상태에서 실행(PAYMENT_MIN_REMAINING=5s)
  test("[S7] 결제창을 연 채 40초 대기 후 [승인] → 선점 시간이 지나 예매가 취소됐어요, 청구 없음", async ({ page }) => {
    test.setTimeout(120_000);
    const w = watch(page, "S7");
    const a = await signup(page);
    note("S7-account", a.email);
    const { ids, seatsUrl } = await holdAs(page, 1);
    await openPg(page);
    await page.waitForTimeout(40_000);
    // 결제창을 연 채 그대로 [승인] → mock-pg가 failUrl(SESSION_EXPIRED)로 보내고 결과 화면은 만료(청구 없음)
    await page.getByTestId("pg-approve").click();
    await expect(page).toHaveURL(/\/reservations\//, { timeout: 30_000 });
    await expect(page.getByTestId("reservation-status")).toContainText("선점 시간이 지나 예매가 취소됐어요", {
      timeout: 20_000,
    });
    await expect(page.getByText("청구된 금액은 없어요")).toBeVisible();
    await shot(page, "D12-result-expired");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "DM12-result-expired");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/me/reservations");
    await expect(page.getByTestId("my-history-table")).toContainText("만료", { timeout: 15_000 });
    await shot(page, "S7-my");
    expect(await seatState(page, seatsUrl, "2F", ids[0])).toBe("open");
    w.flush();
  });

  test("[S8] 결제창을 닫고 선점 시간 경과 → 예약 만료", async ({ page }) => {
    test.setTimeout(120_000);
    const a = await signup(page);
    note("S8-account", a.email);
    await holdAs(page, 1);
    await openPg(page);
    await page.goto("/"); // 결제창을 닫고 떠남
    await page.waitForTimeout(42_000);
    await page.goto("/me/reservations");
    await expect(page.getByTestId("my-history-table")).toContainText("만료", { timeout: 20_000 });
    await shot(page, "S8-my");
  });

  test("[D12] 선점 시간이 지난 예약의 결과 화면(만료) + 내 예매 '만료'", async ({ page }) => {
    test.setTimeout(120_000);
    const w = watch(page, "D12");
    const a = await signup(page);
    note("D12-account", a.email);
    const { ids, seatsUrl, reservationId } = await holdAs(page, 1);
    await page.waitForTimeout(40_000);
    await page.goto(`/reservations/${reservationId}`);
    await expect(page.getByTestId("reservation-status")).toContainText("선점 시간이 지나 예매가 취소됐어요", {
      timeout: 20_000,
    });
    await expect(page.getByText("청구된 금액은 없어요")).toBeVisible();
    await shot(page, "D12-result-expired");
    await page.goto("/me/reservations");
    await expect(page.getByTestId("my-history-table")).toContainText("만료", { timeout: 15_000 });
    await shot(page, "D12-my");
    expect(await seatState(page, seatsUrl, "2F", ids[0])).toBe("open");
    w.flush();
  });
});
