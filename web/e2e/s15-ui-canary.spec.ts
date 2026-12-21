import { expect, test } from "@playwright/test";
import { shot } from "./helpers-capture";

// S15: UI canary(docs/istio.md 9). `make experiment NAME=i9-canary-web-0`(쿠키 canary=1 → v2, 그 외 v1 100%)을 적용한 뒤
//   E2E_CANARY=1 npx playwright test s15-ui-canary
test("[S15] 쿠키 canary=1이면 푸터 web v2, 없으면 web v1", async ({ browser, baseURL }) => {
  test.skip(!process.env.E2E_CANARY, "E2E_CANARY=1일 때만(i9-canary-web-0 적용 후)");
  const plain = await browser.newContext();
  const p1 = await plain.newPage();
  await p1.goto("/");
  await expect(p1.getByTestId("footer-version")).toHaveText("web v1");
  await shot(p1, "S15-1-v1");

  const canary = await browser.newContext();
  await canary.addCookies([{ name: "canary", value: "1", url: baseURL! }]);
  const p2 = await canary.newPage();
  await p2.goto("/");
  await expect(p2.getByTestId("footer-version")).toHaveText("web v2");
  // 페이지 이동(클라이언트 내비게이션·새로고침)에도 v2가 유지된다
  await p2.getByTestId("featured-cta").click();
  await p2.reload();
  await expect(p2.getByTestId("footer-version")).toHaveText("web v2");
  await shot(p2, "S15-2-v2");
  await plain.close();
  await canary.close();
});
