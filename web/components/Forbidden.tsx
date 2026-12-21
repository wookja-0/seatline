"use client";
// 403 화면: /admin 에서 role≠admin, 남의 예매
import { PageContainer } from "@/components/layout/page-container";
import { ErrorState } from "@/components/ui/error-state";

export function Forbidden() {
  return (
    <PageContainer className="pt-0">
      <ErrorState kind={403} />
    </PageContainer>
  );
}
