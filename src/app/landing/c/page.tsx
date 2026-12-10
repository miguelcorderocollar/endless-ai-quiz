import { DirectionC } from "@/components/landing/DirectionC";
import { landingFacts } from "@/lib/landing/facts";
import { landingMetadata } from "@/lib/landing/metadata";

export const metadata = landingMetadata({ review: true });

export default function LandingDirectionC() {
  return <DirectionC facts={landingFacts()} review="c" />;
}
