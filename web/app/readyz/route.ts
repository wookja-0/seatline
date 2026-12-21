// web은 외부 의존이 없어 살아 있으면 준비됨(API 장애는 화면에서 처리)
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ status: "ok", checks: {} });
}
