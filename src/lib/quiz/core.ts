/**
 * The shared game core (#104, architecture invariant 6): the one place the
 * draw, the grade, the option order and the progress update are written. The
 * web app, the Expo app and Convex all call this module; none of them restate a
 * rule.
 *
 * Pure on purpose. Nothing here imports React, React Native, Next or
 * `convex/_generated` (ESLint enforces it for all of `src/lib/quiz/**`), and
 * nothing reads the clock or `Math.random`: callers inject `random`, `seed` and
 * `now`, which is what makes every function below testable with fixed inputs and
 * what lets the same call run on a phone, in a browser and in a Convex query.
 *
 * Storage is not here either. Where `seen` and `SavedProgress` live (browser
 * storage, AsyncStorage, the Convex outbox) is each app's business; the core
 * takes and returns plain values. ESLint also bans the browser globals here.
 */
import { type Keyed, revealAnswer } from "../questions/bankCodec";
import type { Question } from "../questions/schema";
import { scoreAnswer } from "./elo";
import { RECENT_CAP, type SavedProgress, scoringCount } from "./progress";
import { matchWeight, weightedSample } from "./weighting";

/** What a draw needs to know about the player and the run. */
type DrawContext = {
  /** Ids already shown this run. Never drawn again. */
  seen: ReadonlySet<string>;
  /** Empty means the whole bank. */
  categories: ReadonlySet<string>;
  /** Null draws uniformly: guests with no history, and the very first question. */
  rating: number | null;
};

/** The fields a draw reads, so Convex rows (`questionId`) can use it too. */
type Drawable = { category: string; difficulty: number };

function eligible<T extends Drawable>(
  items: readonly T[],
  idOf: (item: T) => string,
  ctx: Pick<DrawContext, "seen" | "categories">,
): T[] {
  return items.filter(
    (item) =>
      !ctx.seen.has(idOf(item)) &&
      (ctx.categories.size === 0 || ctx.categories.has(item.category)),
  );
}

/**
 * The questions a run may still draw: not in `seen`, and in `categories` unless
 * that set is empty. Every draw goes through this, and callers that hold a
 * bank or a page outside the core (the web's playable bank) use it too, so
 * the eligibility rule exists once.
 */
export function filterBank(
  bank: readonly Question[],
  ctx: Pick<DrawContext, "seen" | "categories">,
): Question[] {
  return eligible(bank, (q) => q.id, ctx);
}

/**
 * Whether a question can be graded: its answer is one of its options. A banked
 * question reads its answer lazily from `answerKey` (#105, #155), and a row whose
 * key matches no option reads "" and would mark every pick wrong with nothing
 * highlighted (#194). Every draw below skips such a question, so none reaches
 * `grade()`. The check reads `answer`, so it decodes only the questions a draw
 * actually picks, never the whole pool.
 */
export function hasDecodableAnswer(question: Pick<Question, "answer" | "options">): boolean {
  return question.answer !== "" && question.options.includes(question.answer);
}

/** Share of `nextQuestion` picks that ignore the rating (uniform), against filter bubbles. */
const EXPLORATION = 0.15;

/**
 * The next question for a run, or null when the bank is spent for this filter.
 * Excludes `seen`, honours the category filter and Elo-matches to `rating`
 * (#32, `matchWeight`): newcomers mostly see easy questions, experts hard ones,
 * and an exploration floor keeps off-level ones surfacing. Null is uniform.
 */
export function nextQuestion(
  bank: readonly Question[],
  ctx: DrawContext,
  random: () => number,
): Question | null {
  // A pick that cannot be graded is set aside and the draw repeats on what is
  // left. With a clean bank this is one pass and the same `random` calls.
  const skipped = new Set(ctx.seen);
  for (;;) {
    const pool = filterBank(bank, { ...ctx, seen: skipped });
    if (pool.length === 0) return null;
    const rating = ctx.rating;
    let pick: Question | null;
    if (rating === null || random() < EXPLORATION) {
      pick = pool[Math.floor(random() * pool.length)] ?? null;
    } else {
      const weights = pool.map((q) => matchWeight(q.difficulty, rating));
      pick = weightedSample(pool, weights, 1, random)[0] ?? null;
    }
    if (pick === null) return null;
    if (hasDecodableAnswer(pick)) return pick;
    skipped.add(pick.id);
  }
}

/**
 * The opening question when the player has no history yet: a uniform pick, so a
 * restart does not replay the same first card. Everything after it is
 * `nextQuestion`.
 */
export function firstQuestion(
  bank: readonly Question[],
  random: () => number,
): Question | null {
  return nextQuestion(
    bank,
    { seen: new Set(), categories: new Set(), rating: null },
    random,
  );
}

/**
 * A page of up to `count` questions, without replacement, with the same filter
 * and Elo weighting as `nextQuestion`, but without its exploration floor:
 * `nextQuestion` ignores the rating on a share of picks, `drawPage` never does. This is the server's `questions:draw` and
 * the phone's offline draw: one function, so online and offline cannot diverge.
 * A null rating samples uniformly.
 */
export function drawPage(
  bank: readonly Question[],
  ctx: DrawContext,
  count: number,
  random: () => number,
): Question[] {
  // Questions that cannot be graded are set aside and replaced from what is
  // left (see `hasDecodableAnswer`). With a clean bank this is one `drawPageOf` call.
  const out: Question[] = [];
  const skipped = new Set(ctx.seen);
  while (out.length < count) {
    const got = drawPageOf(bank, (q) => q.id, { ...ctx, seen: skipped }, count - out.length, random);
    if (got.length === 0) break;
    for (const q of got) {
      skipped.add(q.id);
      if (hasDecodableAnswer(q)) out.push(q);
    }
  }
  return out;
}

/** `drawPage` over rows that are not `Question` (Convex documents key on `questionId`). */
export function drawPageOf<T extends Drawable>(
  items: readonly T[],
  idOf: (item: T) => string,
  ctx: DrawContext,
  count: number,
  random: () => number,
): T[] {
  const pool = eligible(items, idOf, ctx);
  if (pool.length === 0) return [];
  const rating = ctx.rating;
  // Equal weights make the sampler uniform, which is what a null rating means.
  const weights = pool.map((q) =>
    rating === null ? 1 : matchWeight(q.difficulty, rating),
  );
  return weightedSample(pool, weights, count, random);
}

type Grade = {
  correct: boolean;
  /** The right option, for the reveal. */
  answer: string;
};

/**
 * Grades a pick against the question's own answer, locally and at once
 * (invariant 5). The server re-grades every submitted pick (invariant 4) by
 * calling this same function against its copy.
 *
 * Takes either a plain `answer` (Convex, decoded rows) or a bank row's
 * `answerKey` (#105), so a client can grade straight from `bank.json` without
 * the answer ever sitting in plain text. A keyed row whose key matches no
 * option grades every pick wrong and reveals an empty answer.
 */
export function grade(
  question: Pick<Question, "answer"> | Keyed,
  picked: string,
): Grade {
  const answer =
    "answerKey" in question ? (revealAnswer(question) ?? "") : question.answer;
  return { correct: answer !== "" && picked === answer, answer };
}

type PresentedOptions = {
  /** The options in the order to show. */
  options: string[];
  /** Where the right option landed in `options`; -1 if the answer is not among them. */
  answerIndex: number;
};

/**
 * A small deterministic PRNG (mulberry32) for call sites that need a seeded
 * `random`: tests, and `presentOptions`. Production draws pass `Math.random`.
 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A fresh seed for one presentation of a question: a 32-bit integer from the
 * injected `random`, which is `Math.random` in the apps and a seeded generator
 * in tests. Store it with the current question so a re-render, a resume or a
 * reload shows the same order; draw a new one when the question is shown again.
 */
export function presentationSeed(random: () => number): number {
  return Math.floor(random() * 0x100000000);
}

/**
 * The option order for one presentation of a question (#54). The same
 * `(question, seed)` always gives the same order, so a re-render, a resumed
 * session and a test all agree; a new presentation passes a new seed. Does not
 * mutate the question. Grade by option text, never by position, so reordering
 * cannot change a verdict.
 */
export function presentOptions(
  question: Pick<Question, "options" | "answer"> | Keyed,
  seed: number,
): PresentedOptions {
  const options = [...question.options];
  const random = seededRandom(seed);
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [options[i], options[j]] = [options[j]!, options[i]!];
  }
  // A bank row (#105) carries `answerKey`; the answer is resolved from it, so
  // shuffling a keyed row never needs the plain answer stored anywhere.
  const answer = "answerKey" in question ? revealAnswer(question) : question.answer;
  return { options, answerIndex: answer === null ? -1 : options.indexOf(answer) };
}

type AnswerResult = {
  question: Pick<Question, "id" | "difficulty">;
  correct: boolean;
  /** Epoch milliseconds. Injected so the core never reads the clock. */
  now: number;
};

/**
 * Applies one graded answer to the saved progress and returns the new value:
 * the Elo move, the counters, the streak, the done list and the recent ring.
 * The streak counts right answers in a row, the same rule as the server's
 * rollup (`convex/answers.ts`), so a guest has one (#68). For a signed-in player the
 * server rating still wins when the answer drains (#3/#4); this is the instant
 * optimistic number.
 */
export function applyAnswer(
  progress: SavedProgress,
  result: AnswerResult,
): SavedProgress {
  const { question, correct, now } = result;
  const { rating } = scoreAnswer(
    progress.rating,
    question.difficulty,
    correct,
    scoringCount(progress),
  );
  return {
    ...progress,
    rating,
    answered: progress.answered + 1,
    ...(progress.serverAnswered === undefined
      ? {}
      : { serverAnswered: progress.serverAnswered + 1 }),
    correct: progress.correct + (correct ? 1 : 0),
    streak: correct ? progress.streak + 1 : 0,
    completed:
      correct && !progress.completed.includes(question.id)
        ? [...progress.completed, question.id]
        : progress.completed,
    recent: [...progress.recent, { id: question.id, correct, at: now }].slice(
      -RECENT_CAP,
    ),
    lastPlayed: new Date(now).toISOString().slice(0, 10),
  };
}
