import { collectDefaultMetrics, register } from "prom-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const g = globalThis as { __seatlineMetrics?: boolean };
if (!g.__seatlineMetrics) {
  collectDefaultMetrics();
  g.__seatlineMetrics = true;
}

export async function GET() {
  return new Response(await register.metrics(), { headers: { "Content-Type": register.contentType } });
}
