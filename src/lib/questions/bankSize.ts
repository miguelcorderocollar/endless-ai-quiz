import { join } from "node:path";

import { buildBankBundle } from "./bankBundle";

/**
 * How many published questions the bank holds, for the first-visit intro
 * ("1,035 questions"). Node-only, and called from the static `/` page, so it
 * runs once per build and the client never asks the backend for it: a guest
 * makes zero Convex calls (docs/architecture.md). The number is as fresh as the
 * last deploy, which is when the bank last changed anyway.
 *
 * Null when the content directory cannot be read, so the intro drops the count
 * instead of failing the build over a nicety.
 */
export function bankSize(root: string = process.cwd()): number | null {
  try {
    return buildBankBundle(join(root, "content", "questions")).count;
  } catch {
    return null;
  }
}
