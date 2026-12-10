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
 * The share card for the landing page. `/landing` is the page to link and the
 * one a search engine should keep; `/landing/a`, `/b` and `/c` are the three
 * directions under review, so they point at it as canonical and stay out of
 * the index. The image is `src/app/landing/opengraph-image.tsx`, which Next
 * attaches to `/landing` only (the page that gets shared); the layout there sets
 * `metadataBase`.
 */
export function landingMetadata({ review = false }: { review?: boolean } = {}): Metadata {
  const description = landingDescription(landingFacts());
  return {
    title: LANDING_TITLE,
    description,
    alternates: { canonical: "/landing" },
    robots: review ? { index: false, follow: true } : undefined,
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
