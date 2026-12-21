import { expect, type Page } from "@playwright/test";
import { signup } from "./helpers";

/** 가입 → 공연 1 두 번째 회차 → 2층 빈 좌석 n개 선점 → 결제 수단 화면 */
export async function holdSeats(page: Page, n = 2) {
  await signup(page);
  await page.goto("/");
  await page.getByTestId("featured-cta").click();
  await page.locator('[data-testid^="show-"][role="radio"]').nth(1).click();
  await page.getByTestId("event-book").click();
  // 대기열: 대기 0명이면 바로 입장 → 1초 뒤 좌석 화면
  await expect(page).toHaveURL(/\/shows\/.+\/(queue|seats)/);
  await expect(page).toHaveURL(/\/shows\/.+\/seats/, { timeout: 60_000 });
  await page.getByTestId("zone-2F").click();
  const open = page.locator('[data-testid^="seat-2F-"][data-state="open"]');
  await expect(open.first()).toBeVisible();
  const total = await open.count();
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push((await open.nth(total - 1 - i * 3).getAttribute("data-testid"))!);
  for (const id of ids) await page.getByTestId(id).click();
  await page.getByTestId("seats-hold").click();
  await expect(page).toHaveURL(/\/checkout\//);
  return ids;
}

/** 결제 수단 화면 → 결제창(mock-pg) 열기 */
export async function openPg(page: Page) {
  await page.getByTestId("checkout-agree").check();
  await page.getByTestId("checkout-pay").click();
  await expect(page).toHaveURL(/\/pg\/checkout\//);
}
