// 요청마다 JSON 접근 로그(docs/observability.md 로그 필드: ts KST, level, service, trace_id, msg).
// trace_id는 Envoy가 넘기는 W3C traceparent에서 꺼낸다.
import { NextResponse, type NextRequest } from "next/server";

function nowKst() {
  return new Date(Date.now() + 9 * 3600e3).toISOString().replace(/\.\d{3}Z$/, "+09:00");
}

export function proxy(req: NextRequest) {
  const tp = req.headers.get("traceparent") ?? "";
  const parts = tp.split("-");
  console.log(
    JSON.stringify({
      ts: nowKst(),
      level: "info",
      service: process.env.SERVICE_NAME || "web",
      trace_id: parts.length === 4 ? parts[1] : "",
      span_id: parts.length === 4 ? parts[2] : "",
      msg: "http request",
      method: req.method,
      route: req.nextUrl.pathname,
    }),
  );
  return NextResponse.next();
}

export const config = {
  // 정적 파일·헬스체크·메트릭은 남기지 않는다
  matcher: ["/((?!_next/|favicon|healthz|readyz|metrics).*)"],
};
