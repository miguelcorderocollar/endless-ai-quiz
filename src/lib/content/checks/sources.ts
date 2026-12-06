import type { Question } from "../../questions/schema";
import { type Finding, error } from "../finding";

/** The one thing the check needs from a HEAD request. Injected so tests need no network. */
export type Head = (url: string) => Promise<{ ok: boolean; status: number }>;

/** Rule 5: a URL source has to answer. One retry on a network error only; an HTTP status is final. */
export async function checkUrlSource(q: Question, head: Head): Promise<Finding[]> {
  if (q.source.kind !== "url") return [];
  const { url } = q.source;
  try {
    const res = await head(url).catch(() => head(url));
    return res.ok ? [] : [error(q.id, "dead-source", `${url} returned ${res.status}`)];
  } catch (fetchErr) {
    return [error(q.id, "dead-source", `${url} is unreachable: ${(fetchErr as Error).message}`)];
  }
}
