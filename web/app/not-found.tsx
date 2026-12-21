import { PageContainer } from "@/components/layout/page-container";
import { Shell } from "@/components/layout/shell";
import { ErrorState } from "@/components/ui/error-state";

export default function NotFound() {
  return (
    <Shell>
      <PageContainer className="pt-0">
        <ErrorState kind={404} />
      </PageContainer>
    </Shell>
  );
}
