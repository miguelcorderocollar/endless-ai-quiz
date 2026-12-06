import { type ContentBank, readContentBank } from "../../src/lib/content/read";
import { Fail } from "./cli.mts";

/**
 * The content loader for scripts that must not run on a broken bank: a
 * malformed file is a one-line message and exit code 1, not a stack trace or a
 * silently shorter bank. (`validate` uses `readContentBank` directly because it reports
 * the same errors as findings.)
 */
export function loadBankStrict(hint = "run `npm run validate`.", dir?: string): ContentBank {
  const bank = readContentBank(dir);
  if (bank.fileErrors.length === 0) return bank;
  throw new Fail(
    [...bank.fileErrors.map((e) => `${e.file}: ${e.issues.join("; ")}`), `bank has file errors, ${hint}`].join("\n"),
  );
}
