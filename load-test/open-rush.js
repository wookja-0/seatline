// 오픈 러시 부하 테스트(docs/operations.md "부하 테스트"). make loadtest [VUS=1000] [SHOW_INDEX=0] [EVENT_ID=<대표 공연>]
// 흐름: (사전 생성 계정) 로그인 → 대기열 진입 → 2초 폴링 → 입장 → 좌석 조회 → 빈 좌석 1–2개 예약
//       → 결제 시작 → mock-pg 결제창 승인(/pg/checkout/.../authorize 를 HTTP로) → confirm
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import exec from "k6/execution";

const BASE = __ENV.BASE_URL || "http://localhost";
const VUS = Number(__ENV.VUS || 1000);
const RUN = __ENV.RUN_ID || `${Date.now()}`;

export const options = {
  setupTimeout: "15m",
  scenarios: {
    rush: { executor: "per-vu-iterations", vus: VUS, iterations: 1, maxDuration: __ENV.MAX_DURATION || "20m", startTime: "0s" },
  },
  thresholds: {
    "http_req_duration{api:queue}": ["p(95)<300"],
    "http_req_duration{api:reservation,expected:yes}": ["p(95)<800"],
    http_5xx: ["rate<0.01"],
    unexpected_failures: ["count==0"],
  },
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
};

const r5xx = new Rate("http_5xx");
const r429 = new Rate("http_429");
const unexpected = new Counter("unexpected_failures");
const confirmed = new Counter("reservations_confirmed");
const seatConflict = new Counter("seat_not_available");
const admitWait = new Trend("queue_wait_seconds");

const json = (body, token, extra = {}) => ({
  headers: Object.assign({ "Content-Type": "application/json" }, token ? { Authorization: `Bearer ${token}` } : {}, extra),
});
function track(res, tags) {
  r5xx.add(res.status >= 500, tags);
  r429.add(res.status === 429, tags);
  return res;
}
function code(res) {
  try {
    return res.json("error.code");
  } catch (_) {
    return "";
  }
}
function fail(reason) {
  if (reason !== "SEAT_NOT_AVAILABLE" && reason !== "RATE_LIMITED") {
    unexpected.add(1, { reason: String(reason) });
    console.warn(`unexpected failure: ${reason}`);
  }
}

// 사전 생성 계정 풀(가입은 비싼 argon2라 측정 대상에서 뺀다)
export function setup() {
  const ev = __ENV.EVENT_ID || http.get(`${BASE}/api/events?featured=true`).json("items.0.id");
  const shows = http.get(`${BASE}/api/events/${ev}`).json("shows");
  const users = [];
  const batch = [];
  for (let i = 0; i < VUS; i++) {
    const email = `load+${RUN}-${i}@example.com`;
    batch.push(["POST", `${BASE}/api/users`, JSON.stringify({ email, password: "load-test-pw-1", name: `부하${i}` }), json(null)]);
    users.push(email);
    if (batch.length === 50 || i === VUS - 1) {
      http.batch(batch.splice(0));
    }
  }
  return { eventId: ev, showId: shows[Number(__ENV.SHOW_INDEX || 0)].id, users };
}

export default function (data) {
  const i = exec.vu.idInTest - 1;
  const email = data.users[i % data.users.length];
  const login = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email, password: "load-test-pw-1" }), json(null));
  if (!check(login, { login: (r) => r.status === 200 })) return fail(`LOGIN_${login.status}`);
  const token = login.json("accessToken");
  const show = data.showId;

  // 대기열
  const t0 = Date.now();
  let enter = track(http.post(`${BASE}/api/queue/${show}/enter`, null, Object.assign(json(null, token), { tags: { api: "queue" } })), { api: "queue" });
  while (enter.status === 429) {
    sleep(1 + Math.random());
    enter = track(http.post(`${BASE}/api/queue/${show}/enter`, null, Object.assign(json(null, token), { tags: { api: "queue" } })), { api: "queue" });
  }
  if (enter.status !== 200) return fail(code(enter) || `ENTER_${enter.status}`);
  let admission = null;
  for (let n = 0; n < 600 && !admission; n++) {
    const st = track(http.get(`${BASE}/api/queue/${show}/status`, Object.assign(json(null, token), { tags: { api: "queue" } })), { api: "queue" });
    if (st.status === 200 && st.json("state") === "ADMITTED") admission = st.json("admissionToken");
    else if (st.status === 404) track(http.post(`${BASE}/api/queue/${show}/enter`, null, Object.assign(json(null, token), { tags: { api: "queue" } })), { api: "queue" });
    else sleep(2);
  }
  if (!admission) return fail("NOT_ADMITTED");
  admitWait.add((Date.now() - t0) / 1000);

  // 좌석: 무작위 구역에서 빈 좌석 1–2개
  const zones = ["A", "B", "C", "2F"];
  const want = 1 + Math.floor(Math.random() * 2);
  let res = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const z = zones[Math.floor(Math.random() * zones.length)];
    const seats = track(http.get(`${BASE}/api/shows/${show}/seats?zone=${z}`), {}).json("rows.#.seats");
    const open = [];
    (seats || []).forEach((row) => row.forEach((s) => s.state === "AVAILABLE" && open.push(s.seatId)));
    if (open.length < want) continue;
    const start = Math.floor(Math.random() * (open.length - want + 1));
    res = track(
      http.post(`${BASE}/api/reservations`, JSON.stringify({ showId: show, seatIds: open.slice(start, start + want) }), Object.assign(json(null, token, { "X-Admission-Token": admission }), { tags: { api: "reservation", expected: "yes" } })),
      { api: "reservation" },
    );
    if (res.status === 201) break;
    if (code(res) === "SEAT_NOT_AVAILABLE") {
      seatConflict.add(1);
      continue;
    }
    return fail(code(res) || `HOLD_${res.status}`);
  }
  if (!res || res.status !== 201) return fail("SEAT_NOT_AVAILABLE");
  const rid = res.json("id");
  const amount = res.json("amount");

  // 결제 시작(프로젝션 준비 전이면 1초 뒤 재시도)
  let pay;
  for (let n = 0; n < 10; n++) {
    pay = track(http.post(`${BASE}/api/payments`, JSON.stringify({ reservationId: rid, method: "card" }), json(null, token)), {});
    if (pay.status !== 409 || code(pay) !== "RESERVATION_NOT_READY") break;
    sleep(1);
  }
  if (pay.status !== 201) return fail(code(pay) || `PAY_${pay.status}`);
  const checkout = pay.json("checkoutUrl");
  const auth = http.post(`${BASE}${checkout}/authorize`, { outcome: "approve" }, { redirects: 0 });
  const loc = auth.headers.Location || "";
  const pgToken = (loc.match(/pgToken=([^&]+)/) || [])[1];
  if (!pgToken) return fail(`AUTHORIZE_${auth.status}`);
  const conf = track(http.post(`${BASE}/api/payments/confirm`, JSON.stringify({ paymentId: pay.json("paymentId"), pgToken, amount }), json(null, token)), {});
  if (!check(conf, { confirm: (r) => r.status === 200 })) return fail(code(conf) || `CONFIRM_${conf.status}`);
  confirmed.add(1);
}
