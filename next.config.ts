import type { NextConfig } from "next";

import { join } from "node:path";

import { readPublishedBank, writeBankBundle } from "./src/lib/content/bankBundle";
import { buildLandingFacts } from "./src/lib/landing/facts";
import { policyMode, securityHeaders } from "./src/lib/deploy/securityHeaders";

// The web's bank (#17, #67): a stable-URL snapshot of the validated
// content, regenerated on every build and dev boot so the service worker can
// precache it by name. Cheap (a directory read plus JSON parses), so there is
// no flag and no manual step — `public/bank.json` is gitignored. A failure
// here must not fail the build: `npm run validate` is the place that gates
// content problems.
// The intro's question count comes from this same bundle, so it is one source
// (`src/lib/questions/bankSize.ts` reads it back from the inlined env).
let bankCount: number | undefined;
try {
  const { count } = writeBankBundle(__dirname);
  bankCount = count;
  console.log(`Bundled ${count} questions into public/bank.json (the web's bank).`);
} catch (error) {
  console.warn(
    "Skipping the web's bank (public/bank.json): " +
      (error instanceof Error ? error.message : String(error)),
  );
}

// The landing page's numbers and sample questions (`src/lib/landing/facts.ts`):
// read from the same content, so a count on `/landing` cannot drift from the
// bank. The pages may not read files themselves, so they get it as a build-time
// env var. Like the bank above, a failure here must not fail the build; the
// landing copy then speaks without numbers.
let landingFacts = "";
try {
  const { questions } = readPublishedBank(join(__dirname, "content", "questions"));
  landingFacts = JSON.stringify(buildLandingFacts(questions));
} catch (error) {
  console.warn(
    "Skipping the landing facts: " + (error instanceof Error ? error.message : String(error)),
  );
}

const nextConfig: NextConfig = {
  env: {
    LANDING_FACTS: landingFacts,
    ...(bankCount === undefined ? {} : { NEXT_PUBLIC_BANK_SIZE: String(bankCount) }),
  },
  experimental: {
    typedRoutes: true,
  },
  // Security headers on every response, public files and the service worker
  // included (#71). The policy and why it looks the way it does are in
  // `src/lib/deploy/securityHeaders.ts`.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders(policyMode(process.env)) }];
  },
};

export default nextConfig;
