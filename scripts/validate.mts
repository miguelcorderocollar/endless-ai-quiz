/**
 * npm run validate [-- --offline]
 *
 * Loads the bank, runs every content check and prints the findings. The checks
 * live in `src/lib/content/checks` and the wiring in `scripts/lib/runChecks.mts`;
 * this file only prints and sets the exit code. `--offline` skips live Wikipedia
 * and URL requests and uses cached leads.
 */
import type { Finding } from "../src/lib/content/finding";
import { coverageReport } from "../src/lib/content/report";
import { parseCli, runMain } from "./lib/cli.mts";
import { validateBank } from "./lib/runChecks.mts";

const section = (title: string, findings: Finding[]) => [
  `\n${title} (${findings.length})`,
  ...findings.map((f) => `  ${f.id}  ${f.rule}  ${f.message}`),
];

export async function main(argv: string[]): Promise<number> {
  const { values } = parseCli("validate", { offline: { type: "boolean" } }, argv);
  const { questions, findings } = await validateBank({
    offline: values.offline,
    log: (s) => process.stdout.write(s),
  });

  const lines = coverageReport(questions);
  const warnings = findings.filter((f) => f.level === "warn");
  const errors = findings.filter((f) => f.level === "error");
  if (warnings.length) lines.push(...section("Warnings", warnings));
  if (errors.length) lines.push(...section("Errors", errors), "\nvalidate FAILED\n");
  else if (!questions.length) lines.push("\nNo questions found. Add JSON files under content/questions/.\n");
  else lines.push("\nvalidate passed\n");

  console.log(lines.join("\n"));
  return errors.length || !questions.length ? 1 : 0;
}

await runMain(import.meta, main);
