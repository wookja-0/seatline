import { expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/** E2E_RUN=artifacts/e2e/<run> (레포 루트 기준 절대경로 권장) 이면 스크린샷·네트워크 로그를 거기에 남긴다. */
export const RUN = process.env.E2E_RUN || "";

export async function shot(page: Page, name: string, fullPage = true) {
  if (!RUN) return;
  fs.mkdirSync(RUN, { recursive: true });
  await page.mouse.move(2, 2); // hover 상태가 스크린샷에 섞이지 않게
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(RUN, `${name}.png`), fullPage });
}

/** 콘솔 에러와 4xx/5xx 응답을 모아 둔다. */
export function watch(page: Page, label: string) {
  const log: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") log.push(`console.error ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) log.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`);
  });
  return {
    log,
    flush() {
      if (!RUN) return;
      fs.mkdirSync(RUN, { recursive: true });
      fs.writeFileSync(path.join(RUN, `${label}-net.log`), log.join("\n") + "\n");
    },
  };
}

/** 이미 로그인한 상태에서: 공연 1 두 번째 회차 → 2층 빈 좌석 n개 선점 → 결제 수단 화면. 다른 spec 과 좌석이 겹치면(병렬 실행) 다시 고른다. */
export async function holdAs(page: Page, n = 1, zone = "2F") {
  await page.goto("/");
  await page.getByTestId("featured-cta").click();
  await page.locator('[data-testid^="show-"][role="radio"]').nth(1).click();
  await page.getByTestId("event-book").click();
  await page.getByTestId(`zone-${zone}`).click();
  const seatsUrl = page.url();
  for (let attempt = 0; attempt < 5; attempt++) {
    const open = page.locator(`[data-testid^="seat-${zone}-"][data-state="open"]`);
    await expect(open.first()).toBeVisible();
    const total = await open.count();
    const start = Math.floor(Math.random() * Math.max(1, total - n * 3));
    const ids: string[] = [];
    for (let i = 0; i < n; i++)
      ids.push((await open.nth(Math.min(total - 1, start + i * 3)).getAttribute("data-testid"))!);
    for (const id of ids) await page.getByTestId(id).click();
    await page.getByTestId("seats-hold").click();
    try {
      await expect(page).toHaveURL(/\/checkout\//, { timeout: 6_000 });
      return { ids, seatsUrl, reservationId: page.url().match(/checkout\/([^/?#]+)/)![1] };
    } catch {
      await page.reload();
      await page.getByTestId(`zone-${zone}`).click();
    }
  }
  throw new Error("holdAs: 좌석 선점 실패");
}

export async function seatState(page: Page, seatsUrl: string, zone: string, id: string) {
  await page.goto(seatsUrl);
  await page.getByTestId(`zone-${zone}`).click();
  await expect(page.getByTestId(id)).toBeVisible();
  return page.getByTestId(id).getAttribute("data-state");
}
