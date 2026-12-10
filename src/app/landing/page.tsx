import { DirectionA } from "@/components/landing/DirectionA";
import { landingFacts } from "@/lib/landing/facts";
import { landingMetadata } from "@/lib/landing/metadata";

export const metadata = landingMetadata();

/**
 * The promotional page: what gets linked from a CV. It renders the recommended
 * direction; the three under review are at `/landing/a`, `/landing/b` and
 * `/landing/c`. Guest-only like the rest of the web: no Convex, no storage.
 */
export default function LandingPage() {
  return <DirectionA facts={landingFacts()} />;
}
