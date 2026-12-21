import { Suspense } from "react";
import { QueuePage } from "@/components/pages/queue-page";
import { Shell } from "@/components/layout/shell";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Shell variant="flow" step={1}>
      <Suspense>
        <QueuePage showId={id} />
      </Suspense>
    </Shell>
  );
}
