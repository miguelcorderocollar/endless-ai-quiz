import type { Metadata } from "next";

import { LANDING_TITLE, landingDescription } from "./copy";
import { landingFacts } from "./facts";

/**
 * The origin a share image URL is made absolute against. Vercel names it per
 * environment (the production domain, or the branch URL of a preview), so no
 * domain is written here; a local build shares nothing and uses localhost.
 */
export function siteOrigin(env: Record<string, string | undefined>): URL {
  const host =
    env.VERCEL_ENV === "production"
      ? env.VERCEL_PROJECT_PRODUCTION_URL
      : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
  return new URL(host ? `https://${host}` : "http://localhost:3000");
}

/**
 * The share card for the landing page, canonical at `/landing`. The image is
 * `src/app/landing/opengraph-image.tsx`; the layout there sets `metadataBase`.
 */
export function landingMetadata(): Metadata {
  const description = landingDescription(landingFacts());
  return {
    // Absolute: the root layout's title template would add the brand a second time.
    title: { absolute: LANDING_TITLE },
    description,
    alternates: { canonical: "/landing" },
    openGraph: {
      type: "website",
      siteName: "Endless AI",
      title: LANDING_TITLE,
      description,
      url: "/landing",
    },
    twitter: { card: "summary_large_image", title: LANDING_TITLE, description },
  };
}
