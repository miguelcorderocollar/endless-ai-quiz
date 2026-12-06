import type { NextConfig } from "next";

import { writeBankBundle } from "./src/lib/content/bankBundle";
import { securityHeaders } from "./src/lib/deploy/securityHeaders";

// The web's bank (#17, #67): a stable-URL snapshot of the validated
// content, regenerated on every build and dev boot so the service worker can
// precache it by name. Cheap (a directory read plus JSON parses), so there is
// no flag and no manual step — `public/bank.json` is gitignored. A failure
// here must not fail the build: `npm run validate` is the place that gates
// content problems.
try {
  const { count } = writeBankBundle(__dirname);
  console.log(`Bundled ${count} questions into public/bank.json (the web's bank).`);
} catch (error) {
  console.warn(
    "Skipping the web's bank (public/bank.json): " +
      (error instanceof Error ? error.message : String(error)),
  );
}

const nextConfig: NextConfig = {
  experimental: {
    typedRoutes: true,
  },
  // Security headers on every response, public files and the service worker
  // included (#71). The policy and why it looks the way it does are in
  // `src/lib/deploy/securityHeaders.ts`.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders(process.env.NODE_ENV === "development") }];
  },
};

export default nextConfig;
