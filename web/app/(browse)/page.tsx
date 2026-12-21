import { Suspense } from "react";
import { HomePage } from "@/components/pages/home-page";
import { Shell } from "@/components/layout/shell";

export default function Page() {
  return (
    <Shell search>
      <Suspense>
        <HomePage />
      </Suspense>
    </Shell>
  );
}
