import { QuizFromConvex } from "@/components/QuizFromConvex";
import { bankSize } from "@/lib/questions/bankSize";

// Static, so the question count is read from `content/questions` once per
// build and the first visit costs no backend call.
export const dynamic = "force-static";

export default function Home() {
  return <QuizFromConvex bankSize={bankSize()} />;
}
