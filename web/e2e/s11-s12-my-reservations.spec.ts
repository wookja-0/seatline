import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signup } from "./helpers";
import { holdAs, RUN, seatState, shot, watch } from "./helpers-capture";
import { openPg } from "./helpers-booking";

const note = (k: string, v: unknown) => {
  if (!RUN) return;
  fs.mkdirSync(RUN, { recursive: true });
  fs.appendFileSync(path.join(RUN, "notes.jsonl"), JSON.stringify({ k, v }) + "\n");
};

async function payWith(page: Page, outcome: "approve" | "declined" | "limit") {
  await openPg(page);
  await page.getByTestId(`pg-test-outcome-${outcome}`).check();
  await page.getByTestId("pg-approve").click();
}

test("[S11/S12/D13] 내 예매: 이어서 결제, 확정 건 취소(환불), 취소 대화상자", async ({ page }) => {
  test.setTimeout(240_000);
  const w = watch(page, "S11");
  const acct = await signup(page);
  note("S11-account", acct.email);

  // 빈 상태 (D22)
  await page.goto("/me/reservations");
  await expect(page.getByTestId("empty-state")).toBeVisible();
  await shot(page, "D22-empty-my");

  // 1) 확정 1건
  const r1 = await holdAs(page, 1);
  await payWith(page, "approve");
  await expect(page.getByTestId("reservation-status")).toHaveText("예매 확정", { timeout: 30_000 });
  const confirmedUrl = page.url();
  const confirmedId = confirmedUrl.split("/").pop()!;
  // 2) 결제 3회 실패로 취소 1건
  await holdAs(page, 1);
  for (let i = 0; i < 3; i++) await payWith(page, "declined");
  await expect(page.getByTestId("reservation-status")).toContainText("결제가 완료되지 않았어요", { timeout: 30_000 });
  // 3) 선점(HELD) 1건
  const r3 = await holdAs(page, 1);
  const secs = (t: string | null) => {
    const m = /(\d+):(\d\d)/.exec(t ?? "");
    return m ? +m[1] * 60 + +m[2] : -1;
  };
  const timer1 = await page.getByTestId("hold-timer").textContent();
  await page.waitForTimeout(3000);
  // S12: 결제 수단 화면을 떠났다가 내 예매에서 [이어서 결제]
  await page.goto("/me/reservations");
  await expect(page.getByTestId(`my-resume-${r3.reservationId}`)).toBeVisible();
  await shot(page, "D13-my-reservations");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "DM13-my");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByTestId(`my-resume-${r3.reservationId}`).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${r3.reservationId}`));
  const timer2 = await page.getByTestId("hold-timer").textContent();
  note("S12-timers", { before: timer1, after: timer2 });
  expect(secs(timer2)).toBeLessThan(secs(timer1)); // 남은 시간이 새로 시작되지 않고 이어진다
  expect(secs(timer2)).toBeGreaterThan(secs(timer1) - 30);
  await shot(page, "S12-resumed");
  await openPg(page); // 같은 예약으로 결제창 진입
  await shot(page, "S12-pg");
  await page.goBack();

  // 취소 대화상자: 선점
  await page.goto("/me/reservations");
  await page.getByTestId(`my-cancel-${r3.reservationId}`).click();
  await expect(page.getByTestId("cancel-dialog")).toBeVisible();
  await shot(page, "D22-dialog-held", false);
  await page.getByTestId("cancel-dialog-back").click();
  await expect(page.getByTestId("cancel-dialog")).toBeHidden();

  // S11: 확정 건 취소
  await page.getByTestId(`my-cancel-${confirmedId}`).click();
  await expect(page.getByTestId("cancel-dialog")).toBeVisible();
  await shot(page, "D22-dialog-confirmed", false);
  await page.getByTestId("cancel-dialog-confirm").click();
  await expect(page.getByTestId("toast")).toContainText("예매를 취소했어요", { timeout: 15_000 });
  await shot(page, "D22-toast-cancel", false);
  const row = page.getByTestId(`my-history-${confirmedId}`);
  await expect(row).toContainText("취소됨", { timeout: 30_000 });
  await expect(row).toContainText("환불 완료", { timeout: 30_000 });
  await shot(page, "S11-after-cancel");
  expect(await seatState(page, r1.seatsUrl, "2F", r1.ids[0])).toBe("open");
  w.flush();
});
