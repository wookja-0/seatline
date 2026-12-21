import { Suspense } from "react";
import { SeatsPage } from "@/components/pages/seats-page";
import { Shell } from "@/components/layout/shell";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Shell variant="flow" step={2}>
      <Suspense>
        <SeatsPage showId={id} />
      </Suspense>
    </Shell>
  );
}
