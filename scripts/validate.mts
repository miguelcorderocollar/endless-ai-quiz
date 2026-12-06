/**
 * npm run validate [-- --offline] [--allow-unchecked] [--dir <questions-dir>]
 *
 * Loads the bank, runs every content check and prints the findings. The checks
 * live in `src/lib/content/checks` and the wiring in `scripts/lib/runChecks.mts`;
 * this file only prints and sets the exit code. `--offline` skips live Wikipedia
 * and URL requests and uses cached leads. `--dir` reads another folder of
 * question files than `content/questions` (the tests validate fixtures that way).
 *
 * A check that could not run (Wikipedia or a site was busy, down or slow) is a
 * warning with rule `unchecked`, never an error: re-run, and what was fetched
 * is cached. But a live run that left anything unchecked has not validated the
 * bank, so it exits 1 ("validate INCOMPLETE") unless `--allow-unchecked`; the
 * exit code must not say "passed" for questions nobody looked at. An offline
 * run never reaches the network, so it has nothing to leave unchecked.
 */
import type { Finding } from "../src/lib/content/finding";
import { coverageReport } from "../src/lib/content/report";
import { parseCli, runMain } from "./lib/cli.mts";
import { readContentBank } from "../src/lib/content/read";
import { type Deps, realDeps, validateBank } from "./lib/runChecks.mts";

const section = (title: string, findings: Finding[]) => [
  `\n${title} (${findings.length})`,
  ...findings.map((f) => `  ${f.id}  ${f.rule}  ${f.message}`),
];

export async function main(argv: string[], deps: Deps = realDeps): Promise<number> {
  const { values } = parseCli("validate", { offline: { type: "boolean" }, dir: { type: "string" }, "allow-unchecked": { type: "boolean" } }, argv);
  const { questions, findings } = await validateBank({
    offline: values.offline,
    log: (s) => process.stdout.write(s),
    deps,
    ...(values.dir ? { bank: readContentBank(values.dir) } : {}),
  });

  const lines = coverageReport(questions);
  const warnings = findings.filter((f) => f.level === "warn");
  const errors = findings.filter((f) => f.level === "error");
  if (warnings.length) lines.push(...section("Warnings", warnings));
  const unchecked = warnings.filter((f) => f.rule === "unchecked").length;
  const incomplete = unchecked > 0 && !values.offline && !values["allow-unchecked"];
  if (unchecked) {
    lines.push(
      `\n${unchecked} check(s) could not run (network, not content). Re-run \`npm run validate\`; what was fetched is cached.`,
    );
    // A GitHub annotation, so the weekly sources job shows it on the run page.
    if (process.env.GITHUB_ACTIONS) {
      lines.push(`::warning::validate left ${unchecked} check(s) unchecked (Wikipedia or a source site was unreachable)`);
    }
  }
  if (errors.length) lines.push(...section("Errors", errors), "\nvalidate FAILED\n");
  else if (!questions.length) lines.push("\nNo questions found. Add JSON files under content/questions/.\n");
  else if (incomplete) {
    lines.push(`\nvalidate INCOMPLETE: ${unchecked} question(s) were not checked, so this run proves nothing about them. Re-run, or pass --allow-unchecked to accept that.\n`);
  } else lines.push("\nvalidate passed\n");

  console.log(lines.join("\n"));
  return errors.length || !questions.length || incomplete ? 1 : 0;
}

await runMain(import.meta, main);
