import { type Finding, error } from "../../src/lib/content/finding";
import { staticFindings } from "../../src/lib/content/checks";
import { type Page, checkBody, checkLead, checkNoSource, offlineMiss } from "../../src/lib/content/checks/grounding";
import { type UrlProbe, checkUrlSource } from "../../src/lib/content/checks/sources";
import type { Question } from "../../src/lib/questions/schema";
import { type ContentBank, readContentBank } from "../../src/lib/content/read";
import { checkNativeBank } from "./nativeBank.mts";
import { createHttpClient, mapLimit } from "./http.mts";
import { fetchFullText, resolveIntros } from "./wikipedia.mts";

const projectRoot = new URL("../..", import.meta.url).pathname;

/** The network and disk the checks reach through. Tests replace them. */
export type Deps = {
  resolveIntros: (titles: string[], offline: boolean) => Promise<Map<string, Page | undefined>>;
  fetchFullText: (title: string) => Promise<string | null | undefined>;
  probe: UrlProbe;
  nativeBankStale: () => string | null;
};

/** How many source URLs are checked at once. Each host still gets one request at a time, spaced out (`createHttpClient`). */
export const URL_CONCURRENCY = 8;

const sourceClient = createHttpClient({ minIntervalMs: 500, timeoutMs: 15_000 });

/** HEAD, or a one-byte ranged GET for the sites that refuse HEAD. A 206 is `ok`. */
export const realProbe: UrlProbe = (url, method) =>
  sourceClient.request(url, {
    method,
    redirect: "follow",
    headers: {
      "User-Agent": "EndlessAI-QuestionValidator/0.1 (content QA)",
      ...(method === "GET" ? { Range: "bytes=0-0" } : {}),
    },
  });

export const realDeps: Deps = {
  resolveIntros,
  fetchFullText,
  probe: realProbe,
  nativeBankStale: () => checkNativeBank(projectRoot),
};

/** Source grounding (rule 5): Wikipedia leads, then bodies or URLs when online. */
export async function groundingFindings(
  questions: Question[],
  offline: boolean,
  deps: Deps,
  log: (s: string) => void,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const titles = [
    ...new Set(questions.flatMap((q) => (q.source.kind === "wikipedia" ? [q.source.title] : []))),
  ];
  log(`Grounding ${questions.length} questions against ${titles.length} wikipedia articles`);
  const pages = await deps.resolveIntros(titles, offline);
  const misses: Question[] = [];
  for (const q of questions) {
    log(".");
    if (q.source.kind === "wikipedia") {
      const page = pages.get(q.source.title);
      if (!offline || page?.ok) {
        const result = checkLead(q, page ?? { ok: false, reason: "not checked" });
        if (result === "miss") misses.push(q);
        else if (result) findings.push(result);
      }
    } else {
      findings.push(...checkNoSource(q));
    }
  }
  log("\n");
  if (offline) {
    findings.push(...misses.map(offlineMiss));
  } else {
    for (const q of misses) findings.push(await checkBody(q, deps.fetchFullText));
    const urlQuestions = questions.filter((q) => q.source.kind === "url");
    if (urlQuestions.length) log(`Checking ${urlQuestions.length} source URLs, ${URL_CONCURRENCY} at a time\n`);
    const urlFindings = await mapLimit(urlQuestions, URL_CONCURRENCY, async (q) => {
      log(".");
      return checkUrlSource(q, deps.probe);
    });
    findings.push(...urlFindings.flat());
    if (urlQuestions.length) log("\n");
  }
  return findings;
}

/**
 * Loads the bank and runs every content check, returning one flat `Finding[]`.
 * `validate` prints it and `review` flags questions with it, so the two can
 * never disagree about what a check said.
 */
export async function validateBank(
  {
    offline = false,
    log = () => {},
    deps = realDeps,
    bank = readContentBank(),
  }: { offline?: boolean; log?: (s: string) => void; deps?: Deps; bank?: ContentBank } = {},
): Promise<{ questions: Question[]; findings: Finding[] }> {
  const { questions, fileErrors } = bank;
  const findings: Finding[] = fileErrors.map((f) => error(f.file, "schema", f.issues.join(" | ")));

  // The native app's committed bank (#18): a question change that does not reach
  // it ships a phone app playing a different bank than the web.
  const stale = deps.nativeBankStale();
  if (stale) findings.push(error("apps/mobile/assets/bank.json", "native-bank", stale));

  findings.push(...staticFindings(questions));
  if (questions.length) findings.push(...(await groundingFindings(questions, offline, deps, log)));
  return { questions, findings };
}
