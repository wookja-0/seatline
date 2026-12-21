import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/toast";
import { pretendard } from "./fonts";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = { title: "seatline", description: "Kafka와 Istio로 만든 티켓 예매 MSA" };
// APP_VERSION을 빌드가 아니라 실행 시점에 읽는다
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" className={pretendard.variable}>
      <body>
        <Providers
          appVersion={process.env.APP_VERSION || "v1"}
          minRemaining={parseInt(process.env.PAYMENT_MIN_REMAINING || "30", 10)}
        >
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
