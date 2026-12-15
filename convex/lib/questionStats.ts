import type { MutationCtx } from "../_generated/server";
import { authoredQuestionRating, scoreQuestion } from "../../src/lib/quiz/elo";

/**
 * Question ratings from play (#33, architecture decision 7). `submitAnswers`
 * hands over what a batch recorded and this writes `questionStats`, once per
 * touched question: one index read and one insert or patch each, so a batch of
 * n answers costs at most 2n extra operations whatever a question's history,
 * and nothing scans `answerEvents`.
 *
 * The rating only moves here. Scoring and the draw still use the authored
 * difficulty; consuming this rating is a later issue.
 */

/** One recorded answer, as the question's rating sees it. */
export type QuestionOutcome = {
  /** Public question id. */
  questionId: string;
  /** The authored difficulty, the prior a first answer starts from. */
  difficulty: number;
  correct: boolean;
  /** The player's rating when they answered, before the answer moved it. */
  playerRating: number;
};

/**
 * Applies `outcomes` in order, folding every answer to the same question into
 * one write. Answers to different questions are independent, so their order
 * does not matter; answers to the same one run sequentially, as Elo is.
 */
export async function recordQuestionOutcomes(
  ctx: MutationCtx, outcomes: readonly QuestionOutcome[], now: number,
): Promise<void> {
  const byQuestion = new Map<string, QuestionOutcome[]>();
  for (const o of outcomes) {
    const list = byQuestion.get(o.questionId);
    if (list) list.push(o); else byQuestion.set(o.questionId, [o]);
  }
  for (const [questionId, list] of byQuestion) {
    const row = await ctx.db.query("questionStats")
      .withIndex("by_questionId", (q) => q.eq("questionId", questionId)).take(1).then((rows) => rows[0] ?? null);
    let { attempts, correct, rating } = row ?? {
      attempts: 0, correct: 0, rating: authoredQuestionRating(list[0]!.difficulty),
    };
    for (const o of list) {
      ({ rating } = scoreQuestion(rating, o.playerRating, o.correct, attempts));
      attempts += 1;
      if (o.correct) correct += 1;
    }
    if (row) await ctx.db.patch(row._id, { attempts, correct, rating, updatedAt: now });
    else await ctx.db.insert("questionStats", { questionId, attempts, correct, rating, updatedAt: now });
  }
}
