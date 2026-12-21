import { expect, test } from "@playwright/test";
import { signup } from "./helpers";
import { holdAs, shot, watch } from "./helpers-capture";
import { openPg } from "./helpers-booking";

// S16: payment → mock-pg 승인 구간 장애 주입 중 결제(docs/istio.md 5).
//   E2E_FAULT=random: i5-fault-pg-confirm(지연 3s 50%, 503 30%) — 실패하면 재시도 안내, 성공하면 결과 화면
//   E2E_FAULT=all:    i5-fault-pg-confirm-all(503 100%) — 3번 모두 실패 → 보상 화면(결제가 완료되지 않았어요)
const mode = process.env.E2E_FAULT;

test("[S16] 승인 구간 장애 주입 중 결제 → 재시도 안내, 3회째 실패 시 보상 화면", async ({ page }) => {
  test.skip(!mode, "E2E_FAULT=random|all 일 때만(i5 실험 적용 후)");
  test.setTimeout(180_000);
  const w = watch(page, `S16-${mode}`);
  await signup(page);
  await holdAs(page, 1);
  let failures = 0;
  for (let i = 1; i <= 3; i++) {
    await openPg(page);
    await page.getByTestId("pg-approve").click();
    // 승인 성공 → 결과 화면, 승인 실패 → 결제 수단 화면 + 안내(3회째는 결과 화면의 보상 상태)
    await expect(page).toHaveURL(/\/reservations\/|\/checkout\/.+\?failed=CONFIRM_FAILED/, { timeout: 30_000 });
    if (page.url().includes("/reservations/")) break;
    failures = i;
    if (i === 3) break; // 3회째: 예약 취소(비동기) 뒤 결과 화면으로 넘어간다
    const alert = page.getByTestId("checkout-alert");
    await expect(alert).toContainText("결제 승인에 실패했어요");
    await expect(alert).toContainText(`남은 시도 ${3 - i}회`, { timeout: 10_000 });
    await shot(page, `S16-${mode}-fail-${i}`);
  }
  await expect(page).toHaveURL(/\/reservations\//, { timeout: 30_000 });
  const status = page.getByTestId("reservation-status");
  if (failures === 3 || mode === "all") {
    expect(failures).toBe(3);
    await expect(status).toContainText("결제가 완료되지 않았어요", { timeout: 15_000 });
  } else {
    await expect(status).toHaveText("예매 확정", { timeout: 30_000 });
  }
  await shot(page, `S16-${mode}-result`);
  w.flush();
});
