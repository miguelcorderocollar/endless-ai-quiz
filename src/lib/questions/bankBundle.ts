import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { encodeQuestion } from "./bankCodec";
import { type BankBundle, parsePublishedRows } from "./bankFile";
import type { Question } from "./schema";

/**
 * Generates `public/bank.json`: the whole validated content bank in one
 * stable-URL file, so the service worker can precache it by name and the
 * offline fallback (`fallback.ts`) can fetch it. Hashed `/_next/static`
 * chunks cannot do this job — their names are unknowable until after the
 * build, and the fallback is only ever needed on a device that never fetched
 * them while online.
 *
 * Node-only: uses `fs` and `crypto`, so it must never be imported by client
 * code. Called from `next.config.ts` on every build and dev boot, which keeps
 * the file fresh without a manual step and without committing a generated
 * artifact (`public/bank.json` is gitignored). Draft and review rows are
 * excluded; the file holds published questions only.
 *
 * `writeNativeBankBundle` emits the same bytes for the Expo app, where the
 * bundle is committed instead — see the note on that function.
 */
export function buildBankBundle(dir: string, generatedAt?: string): BankBundle {
  const { version, questions } = readPublishedBank(dir);
  generatedAt ??= contentStamp(dir, questions);
  return {
    version,
    generatedAt,
    count: questions.length,
    questions: questions.map(encodeQuestion),
  };
}

/**
 * When the content was last changed, derived from the content rather than the
 * clock (#105). The app adopts a remote bank only when it is newer, so a build
 * stamp would let a redeploy of an older commit push older questions to every
 * phone. Instead: the commit time of the last commit touching the content
 * directory, which a rollback cannot move forward. Without git (an exported
 * tarball) it falls back to the newest `addedAt`, which is also content-only.
 */
export function contentStamp(dir: string, questions: readonly Question[]): string {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cI", "--", "."], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out && !Number.isNaN(Date.parse(out))) return new Date(out).toISOString();
  } catch {
    /* no git: fall through */
  }
  const newest = questions.reduce((max, q) => (q.addedAt > max ? q.addedAt : max), "1970-01-01");
  return `${newest}T00:00:00.000Z`;
}

/**
 * The `generatedAt` values a committed native bundle may carry, or null when
 * git cannot say (no git, or a shallow clone such as CI's depth-1 checkout,
 * where every file looks last touched by the one visible commit).
 *
 * The stamp is the commit time of the last commit touching the content, which
 * cannot be known while that commit is still being written. So the normal
 * one-commit workflow (edit content, `bundle:bank`, commit both) bundles the
 * stamp of the previous content commit, and after the commit the bundle trails
 * the content stamp by exactly one content commit. Two stamps are therefore
 * sound: the latest content commit (bundle regenerated in a follow-up commit)
 * and the one before it (bundle committed with the content). A bundle older
 * than both was generated before an earlier content commit and is stale.
 */
export function acceptableBundleStamps(dir: string): string[] | null {
  try {
    const git = (args: string[]) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (git(["rev-parse", "--is-shallow-repository"]) !== "false") return null;
    const stamps = git(["log", "-2", "--format=%cI", "--", "."])
      .split("\n")
      .filter((line) => line && !Number.isNaN(Date.parse(line)))
      .map((line) => new Date(line).toISOString());
    return stamps.length ? stamps : null;
  } catch {
    return null;
  }
}

/** The published questions in plain form, plus the content hash. */
export function readPublishedBank(dir: string): { version: string; questions: Question[] } {
  const hash = createHash("sha256");
  const questions: Question[] = [];
  for (const name of readdirSync(dir)
    .filter((entry) => entry.endsWith(".json"))
    .sort()) {
    const raw = readFileSync(join(dir, name), "utf8");
    hash.update(raw);
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows)) continue;
    // The same schema and the same rule as every other reader of the bank: a
    // row that does not parse is a content bug the pipeline should have caught,
    // and it is dropped rather than shipped.
    questions.push(...parsePublishedRows(rows));
  }
  return { version: hash.digest("hex").slice(0, 12), questions };
}

/** Writes the bundle where Next serves it verbatim. */
export function writeBankBundle(projectRoot: string): { path: string; count: number } {
  const bundle = buildBankBundle(join(projectRoot, "content", "questions"));
  const outPath = join(projectRoot, "public", "bank.json");
  mkdirSync(join(projectRoot, "public"), { recursive: true });
  writeFileSync(outPath, JSON.stringify(bundle));
  return { path: outPath, count: bundle.count };
}

/**
 * The same bundle, written where the native app can bundle it.
 *
 * The web fetches `public/bank.json` at runtime behind a stable URL. There is no
 * equivalent on a phone: a file read needs `expo-file-system` plus an
 * `expo-asset` handle, and a network fetch of the same bytes would defeat the
 * point of offline play. So the native app imports the JSON straight into the
 * JS bundle, which Metro resolves at build time and the OS then has inside the
 * APK. Same generator, same schema-parsed rows, one content source.
 *
 * Unlike `public/bank.json` this file is committed rather than regenerated on
 * every build, because a Metro bundle is not something a Next build hook can
 * refresh. `npm run validate` fails when it drifts from `content/questions`, so
 * a stale asset cannot ship quietly; `npm run bundle:bank` rewrites it.
 */
export function nativeBankBundlePath(projectRoot: string): string {
  return join(projectRoot, "apps", "mobile", "assets", "bank.json");
}

export function writeNativeBankBundle(projectRoot: string): { path: string; count: number } {
  const outPath = nativeBankBundlePath(projectRoot);
  // Keep the committed timestamp while the content is unchanged, so a re-run
  // with nothing new writes identical bytes instead of a noisy diff.
  let previous: { version?: unknown; generatedAt?: unknown } | null;
  try {
    previous = JSON.parse(readFileSync(outPath, "utf8")) as {
      version?: unknown;
      generatedAt?: unknown;
    };
  } catch {
    previous = null;
  }
  const dir = join(projectRoot, "content", "questions");
  const { version } = readPublishedBank(dir);
  const keep =
    previous?.version === version && typeof previous.generatedAt === "string"
      ? previous.generatedAt
      : undefined;
  const bundle = buildBankBundle(dir, keep);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(bundle));
  return { path: outPath, count: bundle.count };
}
