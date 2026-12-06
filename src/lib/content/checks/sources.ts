import type { Question } from "../../questions/schema";
import { type Finding, error, warn } from "../finding";
import { unchecked } from "./grounding";

/**
 * The one thing the check needs from the network: the status of a request.
 * Injected so tests need no network. The real one (`scripts/lib/runChecks.mts`)
 * owns the timeout, the retries and the `Range` header on a `GET`.
 */
export type UrlProbe = (url: string, method: "HEAD" | "GET") => Promise<{ ok: boolean; status: number }>;

/** Many sites refuse a bare HEAD, so these two are retried as a ranged GET. */
const HEAD_REFUSED = new Set([403, 405]);

/** Sites that turn automated clients away. The page may be fine, so a person has to look. */
const BOT_WALL = new Set([401, 403]);

/** A DNS answer of "no such host" is a dead source, not a blip. */
const noSuchHost = (e: unknown) => (e as { cause?: { code?: string } })?.cause?.code === "ENOTFOUND";

/**
 * Rule 5: a URL source has to answer. HEAD first, then a ranged GET when the
 * site refuses HEAD (403/405). A 4xx the site means is an error; a rate limit,
 * a 5xx or a timeout is the warning `unchecked` ("could not check"), and a bot
 * wall (401/403) is the warning `bot-wall`; neither says anything about the page.
 */
export async function checkUrlSource(q: Question, probe: UrlProbe): Promise<Finding[]> {
  if (q.source.kind !== "url") return [];
  const { url } = q.source;
  try {
    let res = await probe(url, "HEAD");
    if (!res.ok && HEAD_REFUSED.has(res.status)) res = await probe(url, "GET");
    if (res.ok) return [];
    if (BOT_WALL.has(res.status)) {
      // Permanent for that site, so it must not make every live run fail as "incomplete".
      return [warn(q.id, "bot-wall", `${url} answers HTTP ${res.status} to automated requests; open it in a browser to confirm it is live`)];
    }
    if (res.status === 429 || res.status >= 500) return [unchecked(q, `${url} (HTTP ${res.status})`)];
    return [error(q.id, "dead-source", `${url} returned ${res.status}`)];
  } catch (e) {
    if (noSuchHost(e)) return [error(q.id, "dead-source", `${url} is unreachable: no such host`)];
    return [unchecked(q, `${url} (${(e as Error).message})`)];
  }
}
