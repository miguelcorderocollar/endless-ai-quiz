/**
 * How many published questions the bank holds, for the first-visit intro
 * ("1,035 questions").
 *
 * One source: `next.config.ts` writes the versioned bank (`public/bank.json`,
 * #105) on every build and exports its `count` as `NEXT_PUBLIC_BANK_SIZE`, which
 * Next inlines into the client bundle. So the intro and the bank a player
 * actually plays from can never disagree, and a guest's first visit costs no
 * backend call (docs/architecture.md). The number is as fresh as the last
 * build, which is when the bank last changed anyway.
 *
 * Null when the bank could not be bundled, so the intro drops the count
 * instead of showing a wrong one.
 */
export function parseBankSize(raw: string | undefined): number | null {
  if (raw === undefined || raw === "") return null;
  const count = Number(raw);
  return Number.isInteger(count) && count > 0 ? count : null;
}

export const BANK_SIZE: number | null = parseBankSize(process.env.NEXT_PUBLIC_BANK_SIZE);
