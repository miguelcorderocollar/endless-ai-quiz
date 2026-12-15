import type { BatchItemResult, BatchReply, SubmitItem } from "./outboxCore";

/**
 * Test fixtures for the batch wire format (#110), shared by the core's tests
 * and the native adapter's. They stand in for `answers:submitBatch`.
 */

/** Every item recorded; `rating` and `serverAnswered` are the batch's totals. */
export function recordedAll(
  items: readonly Pick<SubmitItem, "eventId">[],
  rating: number,
  serverAnswered?: number,
): BatchReply {
  return {
    results: items.map(({ eventId }) => ({ status: "recorded", eventId, ratingAfter: rating })),
    rating,
    ...(serverAnswered === undefined ? {} : { serverAnswered }),
  };
}

/** A reply with exactly these per-item results, in the order given. */
export function replyOf(
  results: readonly BatchItemResult[],
  rating: number,
  serverAnswered?: number,
): BatchReply {
  return { results, rating, ...(serverAnswered === undefined ? {} : { serverAnswered }) };
}
