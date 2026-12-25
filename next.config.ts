import type { NextConfig } from "next";
const distDir = process.env.OPC_BUILD_DIR || ".next";
if (!/^\.next(?:-[a-z0-9-]+)?$/.test(distDir)) throw new Error("Build directory must be a .next directory inside the project.");
const config: NextConfig = {
  output: "standalone",
  distDir,
  serverExternalPackages: ["pg-boss", "playwright-core"],
  outputFileTracingExcludes: { "/**": ["**/.local/**", "**/.git/**", "**/.env", "**/.env.*"] },
  poweredByHeader: false,
  // Reader images use static assets or the authenticated media routes.
  images: { unoptimized: true },
  experimental: { cpus: 2, serverActions: { bodySizeLimit: "2mb" } },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      // Restrict document capabilities without breaking Next hydration or YouTube embeds.
      { key: "Content-Security-Policy", value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'" },
    ] }];
  },
};
export default config;

