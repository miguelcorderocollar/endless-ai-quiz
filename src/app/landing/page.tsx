import { Landing } from "@/components/landing/Landing";
import { landingFacts } from "@/lib/landing/facts";
import { landingMetadata } from "@/lib/landing/metadata";

export const metadata = landingMetadata();

/**
 * The promotional page: what gets linked from a CV. Guest-only like the rest of the web: no Convex, no storage.
 */
export default function LandingPage() {
  return <Landing facts={landingFacts()} />;
}
