import type { Metadata } from "next";

import { siteOrigin } from "@/lib/landing/metadata";

/**
 * The share image (`opengraph-image.tsx`) belongs to this segment, so the
 * origin its URL is made absolute against is set here.
 */
export const metadata: Metadata = { metadataBase: siteOrigin(process.env) };

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
