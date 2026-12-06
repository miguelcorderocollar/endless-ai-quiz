import type { NextConfig } from "next";

import { writeBankBundle } from "./src/lib/questions/bankBundle";

// The offline fallback bank (#17): a stable-URL snapshot of the validated
// content, regenerated on every build and dev boot so the service worker can
// precache it by name. Cheap (a directory read plus JSON parses), so there is
// no flag and no manual step — `public/bank.json` is gitignored. A failure
// here must not fail the build: the app runs fine without a fallback bank,
// and `npm run validate` is the place that gates content problems.
// The intro's question count comes from this same bundle, so it is one source
// (`src/lib/questions/bankSize.ts` reads it back from the inlined env).
let bankCount: number | undefined;
try {
  const { count } = writeBankBundle(__dirname);
  bankCount = count;
  console.log(`Bundled ${count} questions into public/bank.json (offline fallback).`);
} catch (error) {
  console.warn(
    "Skipping the offline fallback bank: " +
      (error instanceof Error ? error.message : String(error)),
  );
}

const nextConfig: NextConfig = {
  env: bankCount === undefined ? {} : { NEXT_PUBLIC_BANK_SIZE: String(bankCount) },
  experimental: {
    typedRoutes: true,
  },
};

export default nextConfig;
