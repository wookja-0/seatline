// S13 준비: 대기자 N명(기본 300)을 회차 대기열에 넣고, 입장될 때까지 2초마다 status(하트비트)를 부른다.
//   k6 run -e BASE_URL=http://localhost -e N=300 -e SHOW_INDEX=0 load-test/fill-queue.js
// 가입·로그인은 setup에서 미리 하고(argon2 비용), 본 실행은 진입이 거의 동시에 일어나게 한다.
import http from "k6/http";
import { sleep } from "k6";
import exec from "k6/execution";

const BASE = __ENV.BASE_URL || "http://localhost";
const N = Number(__ENV.N || 300);
const RUN = `${Date.now()}`;
export const options = {
  setupTimeout: "10m",
  scenarios: { fill: { executor: "per-vu-iterations", vus: N, iterations: 1, maxDuration: "10m" } },
};
const H = (t) => ({ headers: Object.assign({ "Content-Type": "application/json" }, t ? { Authorization: `Bearer ${t}` } : {}) });

export function setup() {
  const ev = http.get(`${BASE}/api/events?featured=true`).json("items.0.id");
  const show = http.get(`${BASE}/api/events/${ev}`).json(`shows.${Number(__ENV.SHOW_INDEX || 0)}.id`);
  const tokens = [];
  for (let i = 0; i < N; i += 25) {
    const reqs = [];
    for (let j = i; j < Math.min(N, i + 25); j++) {
      const email = `fill+${RUN}-${j}@example.com`;
      reqs.push(["POST", `${BASE}/api/users`, JSON.stringify({ email, password: "fill-queue-pw-1", name: `대기${j}` }), H()]);
    }
    http.batch(reqs);
    const logins = [];
    for (let j = i; j < Math.min(N, i + 25); j++) {
      logins.push(["POST", `${BASE}/api/auth/login`, JSON.stringify({ email: `fill+${RUN}-${j}@example.com`, password: "fill-queue-pw-1" }), H()]);
    }
    http.batch(logins).forEach((r) => tokens.push(r.json("accessToken")));
  }
  return { show, tokens };
}

// 웹 클라이언트와 같게: 2초마다 폴링, 429면 지수 백오프(1·2·4·8초, 최대 30초, docs/web.md).
// 백오프 없이 2초 간격을 고집하면 2,000명이 초당 1,000건을 보내 Gateway 버킷(초당 200)을 계속 넘기고,
// 함께 돌리는 브라우저(S13)가 거의 모든 요청에서 429를 받는다.
const backoff = (n) => Math.min(30, 2 ** n) * (0.5 + Math.random() / 2);

export default function (d) {
  const t = d.tokens[exec.vu.idInTest - 1];
  sleep(Math.random() * 2); // 진입을 2초 안에 흩는다(동시 연결 폭주 완화)
  let r = http.post(`${BASE}/api/queue/${d.show}/enter`, null, H(t));
  for (let n = 0; r.status === 429; n++) {
    sleep(backoff(n));
    r = http.post(`${BASE}/api/queue/${d.show}/enter`, null, H(t));
  }
  let limited = 0;
  for (let i = 0; i < 300; i++) {
    const s = http.get(`${BASE}/api/queue/${d.show}/status`, H(t));
    if (s.status === 200 && s.json("state") === "ADMITTED") return;
    if (s.status === 429) {
      sleep(backoff(limited++));
      continue;
    }
    limited = 0;
    sleep(2);
  }
}
