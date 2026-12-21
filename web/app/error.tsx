"use client";
import { PageContainer } from "@/components/layout/page-container";
import { Shell } from "@/components/layout/shell";
import { ErrorState } from "@/components/ui/error-state";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <Shell>
      <PageContainer className="pt-0">
        <ErrorState kind={500} onRetry={reset} />
      </PageContainer>
    </Shell>
  );
}
