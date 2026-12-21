"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { AppVersionContext, MinRemainingContext } from "@/lib/app-version";

export function Providers({
  children,
  appVersion,
  minRemaining,
}: {
  children: ReactNode;
  appVersion: string;
  minRemaining: number;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5_000,
            refetchOnWindowFocus: false,
            retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
          },
        },
      }),
  );
  return (
    <AppVersionContext.Provider value={appVersion}>
      <MinRemainingContext.Provider value={minRemaining}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </MinRemainingContext.Provider>
    </AppVersionContext.Provider>
  );
}
