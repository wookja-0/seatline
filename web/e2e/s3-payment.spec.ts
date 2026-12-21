import { expect, test } from "@playwright/test";
import { holdSeats, openPg } from "./helpers-booking";

test("[S3] 결제 수단 선택 → 결제창 [승인] → 확정·티켓", async ({ page }) => {
  await holdSeats(page, 2);
  await page.getByTestId("pay-method-card").click();
  await openPg(page);
  await expect(page.getByTestId("pg-amount")).toBeVisible();
  await page.getByTestId("pg-test-outcome-approve").check();
  await page.getByTestId("pg-approve").click();
  await expect(page).toHaveURL(/\/reservations\//, { timeout: 30_000 });
  await expect(page.getByTestId("reservation-status")).toHaveText("예매 확정", { timeout: 30_000 });
  await expect(page.getByTestId("ticket-code")).toHaveText(/^R-[0-9A-F]{8}$/);
});

test("[S4] 결제창 카드 거절 → 사유와 남은 시도 2회, 좌석 계속 선점", async ({ page }) => {
  await holdSeats(page, 1);
  await openPg(page);
  await page.getByTestId("pg-test-outcome-declined").check();
  await page.getByTestId("pg-approve").click();
  await expect(page).toHaveURL(/\/checkout\/.+\?failed=CARD_DECLINED/, { timeout: 30_000 });
  await expect(page.getByTestId("checkout-alert")).toContainText("카드가 거절됐어요");
  await expect(page.getByTestId("checkout-alert")).toContainText("남은 시도 2회", { timeout: 10_000 });
  await expect(page.getByTestId("hold-timer")).toBeVisible();
});
