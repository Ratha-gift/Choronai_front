import type { NextConfig } from "next";

// The shop's back office must not be framed, sniffed or leak its URLs.
// HSTS is ignored over plain HTTP (so localhost and LAN keep working) and
// applies once the app is served over HTTPS.
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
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