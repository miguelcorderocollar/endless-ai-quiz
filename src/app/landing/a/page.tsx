import { DirectionA } from "@/components/landing/DirectionA";
import { landingFacts } from "@/lib/landing/facts";
import { landingMetadata } from "@/lib/landing/metadata";

export const metadata = landingMetadata({ review: true });

export default function LandingDirectionA() {
  return <DirectionA facts={landingFacts()} review="a" />;
}
