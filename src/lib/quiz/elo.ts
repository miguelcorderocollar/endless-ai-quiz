export const STARTING_ELO = 1000;
const K_FACTOR = 24;
/** Cold start (#66): a new player's first answers move the rating further, so it finds its level sooner. */
const K_PLACEMENT = 40;
const PLACEMENT_ANSWERS = 30;

/** Elo K for a player who has already given `answered` answers. */
export function kFactor(answered: number): number {
  return answered < PLACEMENT_ANSWERS ? K_PLACEMENT : K_FACTOR;
}
const MIN_ELO = 0;

/** Difficulty 1 through 5 maps to a question rating, same scale as the player rating. */
export function difficultyRating(difficulty: number): number {
  const clamped = Math.min(5, Math.max(1, Math.round(difficulty)));
  return 600 + clamped * 200;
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
  answered: number = PLACEMENT_ANSWERS,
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
