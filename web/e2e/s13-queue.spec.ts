import { expect, test, type Page } from "@playwright/test";
import { signup } from "./helpers";

// S13은 대기자가 미리 들어가 있어야 한다. 환경 변수 QUEUE_FILLED=1일 때만 돈다.
//   k6 run -e BASE_URL=http://localhost -e N=2000 -e SHOW_INDEX=0 load-test/fill-queue.js &
//   QUEUE_FILLED=1 npx playwright test s13-queue
// 가입 뒤 stats의 대기 인원이 QUEUE_MIN_WAITING(기본 250) 이상이 될 때까지 기다렸다가 진입한다.
const MIN_WAITING = Number(process.env.QUEUE_MIN_WAITING || 250);

async function firstShow(page: Page) {
  const ev = await (await page.request.get("/api/events?featured=true")).json();
  const detail = await (await page.request.get(`/api/events/${ev.items[0].id}`)).json();
  return {
    eventId: ev.items[0].id as string,
    showId: detail.shows[0].id as string,
    otherShowId: detail.shows[1].id as string,
  };
}

// 순번을 읽는다. 그 사이 입장해 좌석 화면으로 넘어가면 무한정 기다리지 않게 짧은 시간 제한을 둔다
const rankOf = async (page: Page) =>
  Number((await page.getByTestId("queue-rank").innerText({ timeout: 3_000 })).replace(/,/g, ""));

test("[S13] 대기열 진입 → 순번 감소 → 새로고침해도 순번 유지 → 입장 후 좌석", async ({ page }) => {
  test.skip(!process.env.QUEUE_FILLED, "QUEUE_FILLED=1일 때만(k6 fill-queue.js로 대기자를 채운 뒤)");
  test.setTimeout(240_000);
  const shots = process.env.E2E_SHOTS;
  const shot = async (name: string) => {
    if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
  };

  const { eventId, showId } = await firstShow(page);
  await signup(page);
  await expect
    .poll(
      async () => {
        const r = await page.request.get(`/api/queue/${showId}/stats`);
        return r.ok() ? (await r.json()).waiting : 0;
      },
      { timeout: 120_000, intervals: [500] },
    )
    .toBeGreaterThanOrEqual(MIN_WAITING);

  await page.goto(`/shows/${showId}/queue?event=${eventId}`);
  await expect(page.getByTestId("queue-state")).toHaveText("대기 중");
  // 첫 진입도 rate limit(429)이면 백오프로 다시 시도한다(docs/web.md)
  await expect(page.getByTestId("queue-rank")).toBeVisible({ timeout: 60_000 });
  const first = await rankOf(page);
  expect(first).toBeGreaterThan(20);
  await shot("S13-1-waiting");

  // 순번이 줄어든다
  await expect.poll(() => rankOf(page), { timeout: 15_000, intervals: [500] }).toBeLessThan(first);
  const before = await rankOf(page);
  await expect(page.getByTestId("queue-ahead")).toContainText("명");

  // 새로고침해도 맨 뒤로 가지 않고 순번이 유지(감소 방향)된다.
  // 대기열이 가득하면 /api/queue가 rate limit(429)에 자주 걸리고 화면은 지수 백오프(1·2·4·8…초, 최대 30초, docs/web.md)로
  // 다시 진입한다. 그사이 입장 속도(초당 50명)로 차례가 와서 바로 좌석 화면으로 갈 수도 있다 — 이것도 맨 뒤로 가지 않았다는 뜻이다.
  const seats = new RegExp(`/shows/${showId}/seats`);
  await page.reload();
  let outcome = "";
  await expect
    .poll(
      async () => {
        if (seats.test(page.url())) return (outcome = "admitted");
        if (await page.getByTestId("queue-rank").isVisible()) return (outcome = "rank");
        return "";
      },
      { timeout: 60_000, intervals: [500] },
    )
    .not.toBe("");
  if (outcome === "rank") {
    const after = await rankOf(page).catch(() => -1);
    if (after >= 0) {
      expect(after).toBeLessThanOrEqual(before);
      expect(after).toBeLessThan(first);
    }
  }
  await shot(`S13-2-reloaded-${outcome}`);

  // 입장 허용 후 좌석 화면으로 자동 이동
  await expect(page).toHaveURL(new RegExp(`/shows/${showId}/seats`), { timeout: 60_000 });
  await expect(page.getByText("입장 유효 시간")).toBeVisible();
  await shot("S13-3-seats");
});

test("[S14] 입장 토큰 없이 좌석 URL 직접 접근 → 대기열로", async ({ page }) => {
  await signup(page);
  const { eventId, otherShowId } = await firstShow(page);
  await page.goto(`/shows/${otherShowId}/seats?event=${eventId}`);
  await expect(page).toHaveURL(new RegExp(`/shows/${otherShowId}/queue`));
  await expect(page.getByTestId("queue-state").or(page.getByTestId("queue-enter-seats"))).toBeVisible();
});
