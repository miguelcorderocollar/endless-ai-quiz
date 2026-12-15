import type { SavedSession } from "../quiz/session";

/**
 * The live play session, kept across client-side navigation (profile → main)
 * so returning does not swap the question. Module level on purpose: it survives
 * App Router navigations and resets on a full reload, where a fresh draw is
 * fine. Written by `usePlaySession`, read back through `restore` in the core,
 * which also decides whether it still applies (same filter, question still in
 * the bank).
 */
export const quizSession = { current: null as SavedSession | null };

export function clearQuizSession(): void {
  quizSession.current = null;
}
