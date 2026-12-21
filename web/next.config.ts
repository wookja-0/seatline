import type { NextConfig } from "next";

// 웹 보안 헤더(docs/security.md). /pg/* 는 mock-pg가 응답하므로 여기 해당 없음.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
