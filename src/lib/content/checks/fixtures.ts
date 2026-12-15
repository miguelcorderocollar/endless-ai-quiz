import type { Question } from "../../questions/schema";

/** A question that passes every check. Tests override only the field under test. */
export function question(overrides: Partial<Question> = {}): Question {
  return {
    id: "lab-0001",
    text: "Which company released GPT-4 in March 2023?",
    options: ["OpenAI", "Google", "Meta", "Anthropic"],
    answer: "OpenAI",
    category: "labs",
    tags: [],
    difficulty: 2,
    explanation: "OpenAI released GPT-4 on 14 March 2023 as the successor to GPT-3.5.",
    source: { kind: "wikipedia", title: "GPT-4", label: "GPT-4" },
    answerAliases: [],
    status: "published",
    addedAt: "2026-01-01",
    ...overrides,
  };
}

/** `n` distinct valid questions, ids lab-0000.., for corpus-level checks. */
export function bank(n: number, make: (i: number) => Partial<Question> = () => ({})): Question[] {
  return Array.from({ length: n }, (_, i) =>
    question({ id: `lab-${String(i).padStart(4, "0")}`, text: `Which of these is fact number ${i}?`, ...make(i) }),
  );
}
