import { Suspense } from "react";
import { CheckoutPage } from "@/components/pages/checkout-page";
import { Shell } from "@/components/layout/shell";

export default async function Page({ params }: { params: Promise<{ reservationId: string }> }) {
  const { reservationId } = await params;
  return (
    <Shell variant="flow" step={3}>
      <Suspense>
        <CheckoutPage id={reservationId} />
      </Suspense>
    </Shell>
  );
}
