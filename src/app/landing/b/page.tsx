import { DirectionB } from "@/components/landing/DirectionB";
import { landingFacts } from "@/lib/landing/facts";
import { landingMetadata } from "@/lib/landing/metadata";

export const metadata = landingMetadata({ review: true });

export default function LandingDirectionB() {
  return <DirectionB facts={landingFacts()} review="b" />;
}
