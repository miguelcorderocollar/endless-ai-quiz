/**
 * The pure parts of `scripts/publish.mts`: what a publish would change, how to
 * cut it into `convex run` calls, and how to label the commit it records.
 */
import type { Question } from "../questions/schema";

/** One question as `questions:sync` takes it. */
export type PublishRow = {
  questionId: string;
  text: string;
  options: string[];
  answer: string;
  category: string;
  difficulty: number;
  explanation: string;
  source: unknown;
  tags: string[];
  addedAt: string;
};

export const toRow = (q: Question): PublishRow => ({
  questionId: q.id,
  text: q.text,
  options: [...q.options],
  answer: q.answer,
  category: q.category,
  difficulty: q.difficulty,
  explanation: q.explanation,
  source: q.source,
  tags: [...q.tags],
  addedAt: q.addedAt,
});

/** Source keys in a fixed order and nothing else, so a re-serialized source compares equal. */
function normSource(s: unknown): unknown {
  if (typeof s !== "object" || s === null) return s;
  const o = s as Record<string, unknown>;
  return { kind: o.kind, title: o.title, url: o.url, label: o.label };
}

const canonical = (r: PublishRow) =>
  JSON.stringify([r.questionId, r.text, r.options, r.answer, r.category, r.difficulty, r.explanation, normSource(r.source), r.tags, r.addedAt]);

export type PublishDiff = { added: string[]; changed: string[]; removed: string[] };

/** What publishing `local` over `remote` would insert, patch and archive. Compares every field the sync writes. */
export function diffRows(local: PublishRow[], remote: PublishRow[]): PublishDiff {
  const remoteById = new Map(remote.map((r) => [r.questionId, canonical(r)]));
  const localIds = new Set(local.map((r) => r.questionId));
  return {
    added: local.filter((r) => !remoteById.has(r.questionId)).map((r) => r.questionId).sort(),
    changed: local.filter((r) => remoteById.has(r.questionId) && remoteById.get(r.questionId) !== canonical(r)).map((r) => r.questionId).sort(),
    removed: remote.filter((r) => !localIds.has(r.questionId)).map((r) => r.questionId).sort(),
  };
}

export const isEmptyDiff = (d: PublishDiff) => d.added.length + d.changed.length + d.removed.length === 0;

export const describeDiff = (d: PublishDiff) => `+${d.added.length} ~${d.changed.length} -${d.removed.length}`;

/**
 * `convex run` takes its arguments as one argv string, and a single argument
 * over about 128 KiB (the Linux limit) is dropped or refused. So rows are packed
 * by serialized size, not by count: a bank of short rows needs a few calls, not
 * one per 25 rows. `maxBytes` leaves room for the `commit` field around them.
 */
export function packBatches(rows: PublishRow[], maxBytes = 64_000, maxRows = 100): PublishRow[][] {
  const batches: PublishRow[][] = [];
  let current: PublishRow[] = [];
  let size = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (current.length > 0 && (size + bytes > maxBytes || current.length >= maxRows)) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += bytes;
  }
  if (current.length) batches.push(current);
  return batches;
}

/** The commit label sync records: the short sha, with `-dirty` when the tree had uncommitted work. */
export const commitLabel = (sha: string, dirty: boolean) => (dirty ? `${sha}-dirty` : sha);
