import type { Metadata } from "next";

import { siteOrigin } from "@/lib/landing/metadata";
import "./landing.css";

/**
 * The share image (`opengraph-image.tsx`) belongs to this segment, so the
 * origin its URL is made absolute against is set here.
 */
export const metadata: Metadata = { metadataBase: siteOrigin(process.env) };

/** The landing routes share one stylesheet (the motion of direction C). */
export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
