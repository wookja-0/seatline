import { Suspense } from "react";
import { AuthPage } from "@/components/pages/auth-page";

export default function Page() {
  return (
    <Suspense>
      <AuthPage mode="signup" />
    </Suspense>
  );
}
