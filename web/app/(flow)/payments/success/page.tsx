import { Suspense } from "react";
import { PaymentReturnPage } from "@/components/pages/payment-return-page";
import { Shell } from "@/components/layout/shell";

export default function Page() {
  return (
    <Shell variant="flow" step={3}>
      <Suspense>
        <PaymentReturnPage kind="success" />
      </Suspense>
    </Shell>
  );
}
