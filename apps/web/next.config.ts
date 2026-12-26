import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { withSentryConfig } from "@sentry/nextjs";

const withNextIntl = createNextIntlPlugin();
const isDev = process.env.NODE_ENV === "development";

const cspDirectives = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.youtube.com http://www.youtube.com https://va.vercel-scripts.com${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https://i.ytimg.com https://img.youtube.com data: blob:",
  "font-src 'self' https://fonts.gstatic.com data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""} https://*.sentry.io https://vitals.vercel-insights.com https://va.vercel-scripts.com`,
  "frame-src 'self' https://www.youtube.com http://www.youtube.com",
];

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: cspDirectives.join("; "),
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Next 16 writes AGENTS.md/CLAUDE.md into the app on dev/build by default.
  // Keep the repository authoritative — generated agent rules are not source.
  agentRules: false,
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "i.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "img.youtube.com",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: securityHeaders,
      },
      {
        source: "/studio",
        headers: securityHeaders,
      },
      {
        source: "/studio/:path*",
        headers: securityHeaders,
      },
      {
        source: "/dashboard",
        headers: securityHeaders,
      },
      {
        source: "/dashboard/:path*",
        headers: securityHeaders,
      },
      {
        source: "/login",
        headers: securityHeaders,
      },
    ];
  },
};

export default withSentryConfig(withNextIntl(nextConfig), {
  silent: true,
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
});
