import type { NextConfig } from "next";

// A second wall behind React's escaping: nothing loads from other sites except
// the Google Fonts stylesheet the design uses (base.css). 'unsafe-inline' is
// needed for Next.js's hydration scripts and inline styles; 'unsafe-eval' is
// only added for `npm run dev` (React Fast Refresh).
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https://*.r2.dev",
  "font-src 'self' data: https://fonts.gstatic.com",
  // 'self' plus the loopback Print Agent port: without it the slip's POST to
  // 127.0.0.1:9123 is refused and printing falls back to the browser dialog.
  "connect-src 'self' http://127.0.0.1:9123 http://localhost:9123",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// The shop's back office must not be framed, sniffed or leak its URLs.
// HSTS is ignored over plain HTTP (so localhost and LAN keep working) and
// applies once the app is served over HTTPS.
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Content-Security-Policy", value: CSP },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=15552000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  // Production image (Dockerfile): a self-contained server in .next/standalone.
  output: "standalone",
  // `npm run dev` opened from other devices on the office WiFi (team preview).
  allowedDevOrigins: ["127.0.0.1", "192.168.*.*"],
  devIndicators: false,
  async headers() {
    return [{ source: "/(.*)", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
