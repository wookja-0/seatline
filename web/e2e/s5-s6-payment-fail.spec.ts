import { expect, test } from "@playwright/test";
import { signup } from "./helpers";
import { holdAs, seatState, shot, watch } from "./helpers-capture";
import { openPg } from "./helpers-booking";

test("[S6] 결제창 [취소] → 결제 수단 화면으로 돌아와 다시 결제 가능", async ({ page }) => {
  await signup(page);
  await holdAs(page, 1);
  await openPg(page);
  await shot(page, "S6-1-pg");
  await page.getByTestId("pg-cancel").click();
  await expect(page).toHaveURL(/\/checkout\/.+\?failed=USER_CANCELED/, { timeout: 30_000 });
  await shot(page, "S6-2-back");
  await expect(page.getByTestId("hold-timer")).toBeVisible();
  await openPg(page); // 다시 결제 가능
  await shot(page, "S6-3-retry-pg");
});

test("[S5] 카드 거절 3번 → 결제가 완료되지 않았어요, 좌석 다시 열림, 내 예매 '결제 3회 실패'", async ({ page }) => {
  const w = watch(page, "S5");
  await signup(page);
  const { ids, seatsUrl } = await holdAs(page, 1);
  for (let i = 1; i <= 3; i++) {
    await openPg(page);
    await page.getByTestId("pg-test-outcome-declined").check();
    await page.getByTestId("pg-approve").click();
    if (i < 3) {
      await expect(page).toHaveURL(/\/checkout\/.+\?failed=CARD_DECLINED/, { timeout: 30_000 });
      await expect(page.getByTestId("checkout-alert")).toContainText(`남은 시도 ${3 - i}회`, { timeout: 10_000 });
      if (i === 1) {
        await shot(page, "S5-1-declined-1");
        await page.getByTestId("checkout-agree").check();
        await shot(page, "D07-checkout-declined-agreed");
        await page.getByTestId("checkout-agree").uncheck();
      }
    }
  }
  await expect(page).toHaveURL(/\/reservations\//, { timeout: 30_000 });
  await expect(page.getByTestId("reservation-status")).toContainText("결제가 완료되지 않았어요", { timeout: 15_000 });
  await shot(page, "S5-2-result-cancelled");
  expect(await seatState(page, seatsUrl, "2F", ids[0])).toBe("open");
  await page.goto("/me/reservations");
  await expect(page.getByTestId("my-history-table")).toContainText("결제 3회 실패");
  await shot(page, "S5-3-my");
  w.flush();
});
