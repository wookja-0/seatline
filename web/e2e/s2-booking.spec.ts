import { expect, test } from "@playwright/test";
import { signup } from "./helpers";

test("[S2] 목록 → 상세 → 회차 선택 → 좌석 2개 선택 → 예약", async ({ page }) => {
  await signup(page);
  await page.goto("/");
  await page.getByTestId("featured-cta").click();
  await expect(page).toHaveURL(/\/events\//);
  const tiles = page.locator('[data-testid^="show-"][role="radio"]');
  await expect(tiles).toHaveCount(2);
  await tiles.nth(1).click();
  await page.getByTestId("event-book").click();
  await expect(page).toHaveURL(/\/shows\/.+\/seats/, { timeout: 60_000 }); // 대기열을 거쳐 입장
  await expect(page.getByTestId("admission-timer")).toBeVisible();
  await page.getByTestId("zone-C").click();
  const open = page.locator('[data-testid^="seat-C-"][data-state="open"]');
  await expect(open.first()).toBeVisible();
  const ids = [await open.nth(0).getAttribute("data-testid"), await open.nth(1).getAttribute("data-testid")];
  for (const id of ids) await page.getByTestId(id!).click();
  await expect(page.getByTestId("seat-summary")).toContainText("2");
  await page.getByTestId("seats-hold").click();
  // 선점 성공 → 결제 수단 화면, 선점 남은 시간
  await expect(page).toHaveURL(/\/checkout\//);
  await expect(page.getByTestId("hold-timer")).toContainText(/[0-4]:\d\d/);
  // 좌석 지도에서 선점 중으로 보인다
  await page.goBack();
  await page.getByTestId("zone-C").click();
  for (const id of ids) {
    await expect(page.getByTestId(id!)).toHaveAttribute("data-state", /held|sold/, { timeout: 15_000 });
  }
});
