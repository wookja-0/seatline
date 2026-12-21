import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signup } from "./helpers";
import { holdAs, RUN, shot, watch } from "./helpers-capture";
import { openPg } from "./helpers-booking";

const note = (k: string, v: unknown) => {
  if (!RUN) return;
  fs.mkdirSync(RUN, { recursive: true });
  fs.appendFileSync(path.join(RUN, "notes.jsonl"), JSON.stringify({ k, v }) + "\n");
};

test("[S3/S9] 승인 → 확정, /payments/success 새로고침해도 같은 결과(중복 승인 없음)", async ({ page }) => {
  const w = watch(page, "S9");
  const acct = await signup(page);
  note("S9-account", acct.email);
  await holdAs(page, 2);
  await page.getByTestId("pay-method-card").click();
  await page.getByTestId("checkout-agree").check();
  await shot(page, "D06-checkout");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "DM06-checkout");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByTestId("checkout-pay").click();
  await expect(page).toHaveURL(/\/pg\/checkout\//);
  await expect(page.getByTestId("pg-amount")).toBeVisible();
  await shot(page, "D08-mockpg");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "DM08-mockpg");
  await page.setViewportSize({ width: 1280, height: 900 });
  // 승인 확인 화면(17)을 잡기 위해 confirm 응답을 3초 지연
  await page.route("**/api/payments/confirm", async (route) => {
    await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  let successUrl = "";
  page.on("request", (r) => {
    if (r.url().includes("/payments/success")) successUrl = r.url();
  });
  await page.getByTestId("pg-approve").click();
  await expect(page.getByTestId("processing")).toBeVisible({ timeout: 10_000 });
  await shot(page, "D17-processing");
  await expect(page).toHaveURL(/\/reservations\//, { timeout: 30_000 });
  await expect(page.getByTestId("reservation-status")).toHaveText("예매 확정", { timeout: 30_000 });
  const code = await page.getByTestId("ticket-code").textContent();
  note("S9-ticket", code);
  await shot(page, "D10-result-confirmed");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "DM10-result-confirmed");
  await page.setViewportSize({ width: 1280, height: 900 });
  // S9: success URL 다시 열기
  expect(successUrl).toContain("pgToken=");
  note("S9-successUrl", successUrl);
  await page.unroute("**/api/payments/confirm");
  await page.goto(successUrl);
  await expect(page).toHaveURL(/\/reservations\//, { timeout: 30_000 });
  await expect(page.getByTestId("reservation-status")).toHaveText("예매 확정", { timeout: 30_000 });
  await expect(page.getByTestId("ticket-code")).toHaveText(code!);
  await shot(page, "S9-reloaded");
  w.flush();
});

test("[S10] successUrl의 amount 변조 → 결제 정보가 올바르지 않아요, 승인 없음", async ({ page }) => {
  await signup(page);
  const { reservationId } = await holdAs(page, 1);
  await openPg(page);
  const pgUrl = page.url();
  const res = await page.request.post(`${pgUrl}/authorize`, { form: { outcome: "approve" }, maxRedirects: 0 });
  expect(res.status()).toBe(303);
  const loc = new URL(res.headers()["location"], pgUrl);
  expect(loc.pathname).toBe("/payments/success");
  const real = loc.searchParams.get("amount");
  loc.searchParams.set("amount", String(Number(real) - 1000));
  note("S10-paymentId", loc.searchParams.get("paymentId"));
  await page.goto(loc.pathname + loc.search);
  await expect(page).toHaveURL(new RegExp(`/checkout/${reservationId}`), { timeout: 30_000 });
  await expect(page.getByTestId("checkout-alert")).toContainText("결제 정보가 올바르지 않아요", { timeout: 15_000 });
  await shot(page, "S10-amount-mismatch");
  // 선점은 유지되고 승인되지 않았다
  await expect(page.getByTestId("hold-timer")).toBeVisible();
});
