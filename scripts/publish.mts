import { execFileSync } from "child_process";
import { createInterface } from "readline/promises";

import { checkDuplicateIds } from "../src/lib/content/checks/corpus";
import { checkPublishedBank } from "../src/lib/content/publishCheck";
import {
  type PublishRow,
  commitLabel,
  describeDiff,
  diffRows,
  isEmptyDiff,
  packBatches,
  toRow,
} from "../src/lib/content/publishPlan";
import { publishedOnly } from "../src/lib/content/read";
import { Fail, parseCli, runMain } from "./lib/cli.mts";
import { loadBankStrict } from "./lib/content.mts";
import { PROD_DEPLOYMENT, PROD_URL } from "./lib/deployments.mts";

/**
 * Syncs the validated bank to a Convex deployment (issue #27, #72).
 *
 * Usage:
 *   `npx tsx scripts/publish.mts`                 # dev deployment (from `.env.local`)
 *   `npx tsx scripts/publish.mts --prod`          # production, after a typed confirmation
 *   `npx tsx scripts/publish.mts --prod --yes`    # production, no prompt (non-interactive)
 *   `npx tsx scripts/publish.mts --check --prod`  # read-only drift report, no credentials
 *   `npx tsx scripts/publish.mts --prod --force`  # production from a dirty tree, recorded as `<sha>-dirty`
 *
 * 1. Loads `content/questions/*.json`, fails on any file error.
 * 2. Reads the target's published list and works out the diff. An empty diff is
 *    a no-op: nothing is written and nothing is confirmed.
 * 3. Production refuses a dirty tree (uncommitted changes to tracked files, or
 *    new files under `content/` or `convex/`) unless `--force`, so the commit
 *    recorded on each row is the one that was published. Dev only warns. Either
 *    way a dirty publish is recorded as `<sha>-dirty`.
 * 4. Runs the internal `questions:sync` mutation in size-packed batches. Sync
 *    inserts new rows and patches changed ones; it never archives.
 * 5. Runs `questions:prune`, which archives published rows whose id is no
 *    longer in the bank.
 *
 * `questions:sync` and `prune` also keep the `questionKeys` table, the slim
 * rows grading reads (#239), in step with `questions`. A bank that already
 * matches is therefore not "nothing to do" while `questions:keysDrift` reports
 * keys missing or stale: the first publish after that table ships has to fill
 * it, and does, even when no question changed. A target that has no
 * `keysDrift` yet (an older deploy) skips the check and behaves as before.
 *
 * Not atomic: batches are separate calls, so a failure part-way leaves the
 * target partly synced. Sync is idempotent, so the fix is to re-run the same
 * command; the failure message says how far it got and that prune has not run.
 *
 * Writes go through `npx convex run`, so publishing needs an authenticated
 * CLI (login / deploy key), not just the deployment URL. The mutations are
 * internal and unreachable from the shipped client.
 *
 * Run `npm run validate` first.
 */

/** Runs one `npx convex run`. Injected so tests never reach for the Convex CLI. */
export type ConvexRun = (fn: string, payload: unknown, target: string[]) => string;

export type GitState = { sha: string; dirty: string[] } | null;

export type PublishDeps = {
  convexRun: ConvexRun;
  git: () => GitState;
  /** Resolves true to go ahead with a production write. */
  confirm: (summary: string) => Promise<boolean>;
  log: (line: string) => void;
};

const realConvexRun: ConvexRun = (fn, payload, target) =>
  execFileSync("npx", ["convex", "run", fn, JSON.stringify(payload), ...target], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

/** The short sha and every uncommitted change that could make it a lie. `null` outside a git checkout. */
const realGit = (): GitState => {
  try {
    const tracked = git("status", "--porcelain", "--untracked-files=no").split("\n").filter(Boolean);
    const untracked = git("ls-files", "--others", "--exclude-standard", "--", "content", "convex")
      .split("\n")
      .filter(Boolean)
      .map((f) => `?? ${f}`);
    return { sha: git("rev-parse", "--short", "HEAD"), dirty: [...tracked, ...untracked] };
  } catch {
    return null; // git metadata is a nicety, not a requirement
  }
};

/** Typed, not y/N: a stray Enter must not write to production. */
const realConfirm = async (summary: string): Promise<boolean> => {
  if (!process.stdin.isTTY) {
    throw new Fail("publishing to production needs a terminal to confirm. Pass --yes to publish non-interactively.");
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${summary}\nType "prod" to continue: `);
    return answer.trim() === "prod";
  } finally {
    rl.close();
  }
};

const realDeps: PublishDeps = { convexRun: realConvexRun, git: realGit, confirm: realConfirm, log: (line) => console.log(line) };

/** The target's published rows, or `null` when the list cannot be read (the sync's own diff is then the guard). */
function readRemote(convexRun: (fn: string, payload: unknown) => string): PublishRow[] | null {
  try {
    const remote = JSON.parse(convexRun("questions:publishedList", {})) as PublishRow[];
    return remote.map((q) => ({
      questionId: q.questionId,
      text: q.text,
      options: q.options,
      answer: q.answer,
      category: q.category,
      difficulty: q.difficulty,
      explanation: q.explanation,
      source: q.source,
      tags: q.tags,
      addedAt: q.addedAt,
    }));
  } catch {
    return null;
  }
}

/** Grading keys missing, stale or left over on the target, or `null` when it cannot say (an older deploy, #239). */
function readKeyDrift(convexRun: (fn: string, payload: unknown) => string): number | null {
  try {
    const drift = JSON.parse(convexRun("questions:keysDrift", {})) as { missingOrStale: number; extra: number };
    return drift.missingOrStale + drift.extra;
  } catch {
    return null;
  }
}

/**
 * Why a `convex run` failed. `execFileSync` puts the whole command line, 64 KB
 * of JSON included, in `e.message`; the backend's reason (for example `sync
 * refused, nothing written: ...`) is on `e.stderr`. So: the tail of stderr, and
 * only when there is none, the message, unless it is just the command line.
 */
export function failureReason(e: unknown): string {
  const lines = (text: unknown) => String(text ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  const stderr = lines((e as { stderr?: unknown })?.stderr);
  if (stderr.length) return stderr.slice(-8).join("\n    ");
  const message = lines(e instanceof Error ? e.message : e);
  const first = message[0] ?? "unknown error";
  return first.startsWith("Command failed:") ? "convex run failed and printed no error (run it by hand to see why)" : first.slice(0, 300);
}

export async function main(argv: string[], overrides: Partial<PublishDeps> = {}): Promise<number> {
  const deps = { ...realDeps, ...overrides };
  const { values } = parseCli(
    "publish",
    {
      prod: { type: "boolean" },
      check: { type: "boolean" },
      yes: { type: "boolean" },
      force: { type: "boolean" },
    },
    argv,
  );
  const toProd = values.prod ?? false;
  const target = toProd ? "prod" : "dev";
  const convexRun = (fn: string, payload: unknown) => deps.convexRun(fn, payload, toProd ? ["--prod"] : []);

  const { questions } = loadBankStrict("run `npm run validate`.");
  const published = publishedOnly(questions);
  if (published.length === 0) throw new Fail("publish aborted: no published questions in the bank.");
  // Two rows with one id may land in different batches, and sync would then
  // quietly overwrite one with the other. `validate` reports it too; this is the
  // refusal before anything is written.
  const duplicateIds = checkDuplicateIds(published);
  if (duplicateIds.length) {
    throw new Fail(
      [`publish aborted: ${duplicateIds.length} published id(s) appear more than once:`, ...duplicateIds.map((f) => `  ${f.id}: ${f.message}`), "Run `npm run validate`."].join("\n"),
    );
  }
  const rows = published.map(toRow);

  // Check mode exits before any CLI invocation or mutation, including on errors.
  if (values.check) {
    const url = toProd ? PROD_URL : process.env.CONVEX_CHECK_URL;
    if (!url) throw new Error("--check needs --prod or CONVEX_CHECK_URL (explicit read target).");
    deps.log(`Checking published bank at ${url}`);
    const diff = await checkPublishedBank(published, url);
    if (diff.missing.length || diff.extra.length || diff.changed.length) {
      console.warn(`${process.env.GITHUB_ACTIONS ? "::warning::" : "warning: "}Published bank drift: ${JSON.stringify(diff)}`);
    } else {
      deps.log(`Published bank matches git (${published.length} questions).`);
    }
    return 0;
  }

  // Fast path: nothing differs, so nothing is confirmed, checked or written.
  const remote = readRemote(convexRun);
  const diff = remote ? diffRows(rows, remote) : null;
  const keyDrift = diff && isEmptyDiff(diff) ? readKeyDrift(convexRun) : null;
  if (diff && isEmptyDiff(diff) && !keyDrift) {
    deps.log(`bank already current on ${target} (${remote!.length} questions), nothing to do.`);
    return 0;
  }

  const state = deps.git();
  if (state && state.dirty.length > 0) {
    const listing = [
      ...state.dirty.slice(0, 10).map((l) => `  ${l}`),
      ...(state.dirty.length > 10 ? [`  ...and ${state.dirty.length - 10} more`] : []),
    ];
    if (toProd && !values.force) {
      throw new Fail(
        [
          "refusing to publish to production from a dirty tree, so the recorded commit would not match what ships:",
          ...listing,
          `Commit first, or pass --force to publish anyway (recorded as ${state.sha}-dirty).`,
        ].join("\n"),
      );
    }
    // Dev is disposable: authors publish drafts-in-progress there. The label still says so.
    deps.log(`warning: publishing from a dirty tree, recorded as ${state.sha}-dirty:\n${listing.join("\n")}`);
  }
  const commit = state ? commitLabel(state.sha, state.dirty.length > 0) : undefined;

  const plan = diff
    ? (keyDrift ? `no question changes, ${keyDrift} grading key(s) to fill` : describeDiff(diff))
    : "diff unknown (could not read the target's list)";
  const summary = `About to write ${rows.length} published questions to ${toProd ? `PRODUCTION (${PROD_DEPLOYMENT})` : "dev"}: ${plan}${commit ? `, commit ${commit}` : ""}.`;
  if (toProd && !values.yes && !(await deps.confirm(summary))) {
    throw new Fail("publish cancelled, nothing written.");
  }
  deps.log(summary);

  const batches = packBatches(rows);
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let keysWritten = 0;
  let written = 0;
  for (const [i, batch] of batches.entries()) {
    try {
      const r = JSON.parse(convexRun("questions:sync", { commit, questions: batch })) as {
        inserted: number;
        updated: number;
        unchanged: number;
        keysWritten?: number;
      };
      inserted += r.inserted;
      updated += r.updated;
      unchanged += r.unchanged;
      keysWritten += r.keysWritten ?? 0;
      written += batch.length;
    } catch (e) {
      throw new Fail(
        [
          `publish FAILED on ${target} at batch ${i + 1} of ${batches.length} (rows ${written + 1}-${written + batch.length} of ${rows.length}): ${failureReason(e)}`,
          `Done before it: ${written} rows (+${inserted} ~${updated} =${unchanged}). The target is partly synced, and prune has not run, so nothing was archived.`,
          "Sync is idempotent: fix the cause and re-run the same command. Rows already written are left alone.",
        ].join("\n"),
      );
    }
  }

  let archived: number;
  let keysArchived = 0;
  try {
    const pruned = JSON.parse(convexRun("questions:prune", { keepIds: rows.map((r) => r.questionId) })) as { archived: number; keysArchived?: number };
    archived = pruned.archived;
    keysArchived = pruned.keysArchived ?? 0;
  } catch (e) {
    throw new Fail(
      [
        `publish FAILED on ${target} in prune: ${failureReason(e)}`,
        `All ${rows.length} rows were synced (+${inserted} ~${updated} =${unchanged}); only the archiving of removed questions is missing.`,
        "Re-run the same command to finish.",
      ].join("\n"),
    );
  }

  const changed = inserted + updated + archived + keysWritten + keysArchived > 0;
  const keys = keysWritten + keysArchived > 0 ? `; grading keys +${keysWritten} -${keysArchived}` : "";
  deps.log(
    changed
      ? `synced ${target}: +${inserted} ~${updated} -${archived} =${unchanged} (${rows.length} published${keys}) in ${batches.length} call(s)${commit ? ` at ${commit}` : ""}.`
      : `bank already current on ${target} (${rows.length} questions), nothing written.`,
  );
  return 0;
}

await runMain(import.meta, (argv) => main(argv));
