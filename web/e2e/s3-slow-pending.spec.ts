import { expect, test } from "@playwright/test";
import { signup } from "./helpers";
import { holdAs, shot, watch } from "./helpers-capture";
import { openPg } from "./helpers-booking";

// mock-pg CONFIRM_LATENCY_MS=12000 (PG_CONFIRM_TIMEOUT 20초 안쪽) 환경에서만 의미가 있다.
// 기본 환경(지연 0)에서는 건너뛴다: E2E_SLOW_PG=1 로 켠다.
test.describe("승인 지연 (mock-pg CONFIRM_LATENCY_MS=12000)", () => {
  test.skip(!process.env.E2E_SLOW_PG, "E2E_SLOW_PG=1 일 때만");

  test("[D18] 10초 넘으면 '평소보다 오래 걸리고 있어요' + 결과 화면으로 이동 버튼, 끝나면 확정", async ({ page }) => {
    test.setTimeout(120_000);
    const w = watch(page, "D18");
    await signup(page);
    await holdAs(page, 2);
    await openPg(page);
    await page.getByTestId("pg-approve").click();
    await expect(page.getByTestId("processing")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("processing-slow")).toBeVisible({ timeout: 15_000 });
    await shot(page, "D18-processing-slow");
    await expect(page.getByTestId("processing-goto-result")).toBeVisible();
    await expect(page).toHaveURL(/\/reservations\//, { timeout: 40_000 });
    await expect(page.getByTestId("reservation-status")).toHaveText("예매 확정", { timeout: 30_000 });
    w.flush();
  });

  test("[D09] 승인 확인 중 결과 화면(pending) → 확정으로 전환", async ({ page }) => {
    test.setTimeout(120_000);
    await signup(page);
    const { reservationId } = await holdAs(page, 2);
    await openPg(page);
    await page.getByTestId("pg-approve").click();
    await expect(page.getByTestId("processing")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(1500); // 서버가 CONFIRMING 으로 기록할 시간
    await page.goto(`/reservations/${reservationId}`);
    await expect(page.getByTestId("reservation-status")).toContainText("승인", { timeout: 10_000 });
    await shot(page, "D09-result-pending");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "DM09-result-pending");
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.getByTestId("reservation-status")).toHaveText("예매 확정", { timeout: 40_000 });
  });
});
