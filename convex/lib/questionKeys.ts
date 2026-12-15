import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * The slim grading row of a published question (#239). `questionKeys` holds
 * what `submitAnswers` needs to grade and score an answer and to point its
 * event at the question; `questions` holds the rest and stays the source of
 * truth. See the table's comment in `convex/schema.ts`.
 */

/** What grading reads of a question, from either table. */
export type GradingKey = {
  /** The `questions` row an `answerEvents` row references. */
  docId: Id<"questions">;
  questionId: string;
  answer: string;
  category: string;
  difficulty: number;
};

/** The fields of a `questionKeys` row, derived from its `questions` row. */
export type KeyFields = Omit<Doc<"questionKeys">, "_id" | "_creationTime">;

export const keyFieldsOf = (q: Doc<"questions">): KeyFields => ({
  questionId: q.questionId,
  questionDocId: q._id,
  answer: q.answer,
  category: q.category,
  difficulty: q.difficulty,
  status: q.status,
});

export const sameKey = (a: KeyFields, b: KeyFields): boolean =>
  a.questionId === b.questionId && a.questionDocId === b.questionDocId && a.answer === b.answer &&
  a.category === b.category && a.difficulty === b.difficulty && a.status === b.status;

/** The key row of a public question id, or null. One index read. */
export async function getKeyRow(ctx: QueryCtx | MutationCtx, questionId: string): Promise<Doc<"questionKeys"> | null> {
  const rows = await ctx.db.query("questionKeys")
    .withIndex("by_questionId", (q) => q.eq("questionId", questionId)).take(1);
  return rows[0] ?? null;
}

/**
 * Makes the key row of a question match the question: inserts it, patches it
 * when anything differs, leaves it alone otherwise. Returns whether it wrote.
 * `existing` is the row already looked up, or undefined to look it up here.
 */
export async function upsertKey(
  ctx: MutationCtx,
  question: Doc<"questions">,
  existing?: Doc<"questionKeys"> | null,
): Promise<boolean> {
  const row = existing === undefined ? await getKeyRow(ctx, question.questionId) : existing;
  const next = keyFieldsOf(question);
  if (!row) {
    await ctx.db.insert("questionKeys", next);
    return true;
  }
  if (sameKey(next, row)) return false;
  await ctx.db.patch(row._id, next);
  return true;
}

/**
 * The published questions among `publicIds`, as grading keys. An id with a key
 * row is answered from it alone (a `questions` row is not read); an id with
 * none, because no publish has filled the table for it yet, falls back to its
 * `questions` row. A null is an unknown or archived question.
 */
export async function loadGradingKeys(
  ctx: QueryCtx | MutationCtx,
  publicIds: readonly string[],
): Promise<Map<string, GradingKey | null>> {
  const keys = new Map<string, GradingKey | null>();
  await Promise.all([...new Set(publicIds)].map(async (questionId) => {
    const key = await getKeyRow(ctx, questionId);
    if (key) {
      keys.set(questionId, key.status === "published" ? {
        docId: key.questionDocId, questionId, answer: key.answer, category: key.category, difficulty: key.difficulty,
      } : null);
      return;
    }
    const row = await ctx.db.query("questions")
      .withIndex("by_questionId", (q) => q.eq("questionId", questionId)).take(1).then((rows) => rows[0] ?? null);
    keys.set(questionId, row && row.status === "published" ? {
      docId: row._id, questionId, answer: row.answer, category: row.category, difficulty: row.difficulty,
    } : null);
  }));
  return keys;
}
