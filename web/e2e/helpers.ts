import { expect, type Page } from "@playwright/test";

export function newAccount() {
  const n = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  return { email: `e2e+${n}@example.com`, password: `pw-${n}-Seatline`, name: "검증유저" };
}

export async function signup(page: Page, a = newAccount()) {
  await page.goto("/signup");
  await page.getByTestId("auth-name").fill(a.name);
  await page.getByTestId("auth-email").fill(a.email);
  await page.getByTestId("auth-password").fill(a.password);
  await page.getByTestId("auth-password-confirm").fill(a.password);
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("header-user-name")).toHaveText(a.name);
  return a;
}
