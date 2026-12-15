export const STARTING_ELO = 1000;
/** The settled K: what a player with a long history moves by. */
const K_FACTOR = 24;
/**
 * Placement (#120): extra K for a new player, shrinking as answers accumulate.
 * `K(n) = 24 + 200 / (1 + n / 10)`, so the first answer moves ~224 x (result -
 * expected), the 10th ~124, the 30th ~74 and the 100th ~42. A rating's
 * uncertainty falls roughly as 1/n (Glicko's RD, TrueSkill's sigma), and the
 * Elo step that matches it falls the same way, with no cliff where a fixed
 * 30-answer switch used to sit. The constants were fitted on the simulated
 * players in `npm run simulate`; docs/architecture.md section 7 has the
 * reasoning and the numbers.
 */
const K_PLACEMENT = 200;
const PLACEMENT_HALF_LIFE = 10;

/**
 * Elo K for a player who has already given `answered` answers. The one place
 * the schedule lives, so the web, the app, Convex and the landing sample agree.
 * A count that is not a usable number (NaN, negative) counts as settled.
 */
export function kFactor(answered: number): number {
  if (!Number.isFinite(answered) || answered < 0) return K_FACTOR;
  return K_FACTOR + K_PLACEMENT / (1 + answered / PLACEMENT_HALF_LIFE);
}
const MIN_ELO = 0;

/** Difficulty 1 through 5 maps to a question rating, same scale as the player rating. */
export function difficultyRating(difficulty: number): number {
  const clamped = Math.min(5, Math.max(1, Math.round(difficulty)));
  return 600 + clamped * 200;
}

/**
 * The starting rating of a question, from its authored difficulty (#33): the
 * prior that play then corrects. d1 to d5 map to 900, 1150, 1400, 1650, 1900,
 * on the same scale as player ratings, so a new player (1000) is expected to
 * get a d1 about 64% of the time and a d5 under 1%. This is the one place the
 * mapping lives. It is deliberately not `difficultyRating`: scoring keeps using
 * that until the draw and scoring consume the calibrated rating (a later issue).
 */
export function authoredQuestionRating(difficulty: number): number {
  const clamped = Math.min(5, Math.max(1, Math.round(Number.isFinite(difficulty) ? difficulty : 3)));
  return 900 + (clamped - 1) * 250;
}

/**
 * K for a question's rating (#33), against the player's settled 24: a question
 * faces many players, so one answer says less about it than about a player.
 */
export const QUESTION_K = 12;
/**
 * Attempts before a question's rating moves at full K. Below it the step ramps
 * linearly (`(attempts + 1) / 30`), so the authored prior holds against a few
 * early answers, which are often the same few players.
 */
export const QUESTION_ATTEMPTS_FLOOR = 30;

/** K for a question that already has `attempts` recorded answers. */
export function questionKFactor(attempts: number): number {
  if (!Number.isFinite(attempts) || attempts < 0) return QUESTION_K;
  return QUESTION_K * Math.min(1, (attempts + 1) / QUESTION_ATTEMPTS_FLOOR);
}

/**
 * The inverse of `scoreAnswer`: the answer is a head to head in which the
 * question "wins" when the player misses. A question everyone gets right is
 * beaten every time and drifts down; one everyone misses drifts up. The move
 * is `-K x (result - expected)` with `expected` the player's chance, so it is
 * smaller when the outcome was predicted, and never exceeds `questionKFactor`
 * for one answer. Unrounded, like every rating.
 */
export function scoreQuestion(
  questionRating: number,
  playerRating: number,
  correct: boolean,
  /** Answers the question already has. Omitted means settled (full K). */
  attempts: number = Number.POSITIVE_INFINITY,
): EloResult {
  const expected = 1 / (1 + 10 ** ((questionRating - playerRating) / 400));
  const delta = -questionKFactor(attempts) * ((correct ? 1 : 0) - expected);
  return { expected, delta, rating: Math.max(MIN_ELO, questionRating + delta) };
}

/**
 * Ratings are stored and scored unrounded (#66); this is the one way to show
 * one. Anything the player reads (masthead, profile, the "you at" line) goes
 * through it, so the number on screen is the number `tierFor` judges.
 */
export function displayRating(rating: number): number {
  return Math.round(rating);
}

type EloResult = {
  expected: number;
  delta: number;
  rating: number;
};

/**
 * One question is scored as a head to head against a virtual opponent whose rating is
 * the question's difficulty. A lucky run of easy questions barely moves the rating, and
 * nailing a hard one moves it a lot.
 */
export function scoreAnswer(
  playerRating: number,
  difficulty: number,
  correct: boolean,
  /** Answers already given; selects the K schedule. Omitted means settled (the base K). */
  answered: number = Number.POSITIVE_INFINITY,
): EloResult {
  const questionRating = difficultyRating(difficulty);
  const expected = 1 / (1 + 10 ** ((questionRating - playerRating) / 400));
  const result = correct ? 1 : 0;
  const delta = kFactor(answered) * (result - expected);
  // Unrounded (#66): a win worth less than half a point used to round to
  // nothing, so a strong player's rating stalled. Round only to display.
  const rating = Math.max(MIN_ELO, playerRating + delta);

  return { expected, delta, rating };
}

export const TIERS = [
  { name: "Curious", min: 0 },
  { name: "Prompt", min: 1000 },
  { name: "Fine-Tuner", min: 1200 },
  { name: "Aligned", min: 1400 },
  { name: "Reasoner", min: 1600 },
  { name: "Post-Singularity", min: 1800 },
] as const;

export function tierFor(rating: number): string {
  // Judge the displayed rating, so a screen reading 1800 is never "Reasoner".
  const shown = displayRating(rating);
  let name: string = TIERS[0]!.name;
  for (const tier of TIERS) {
    if (shown >= tier.min) name = tier.name;
  }
  return name;
}
