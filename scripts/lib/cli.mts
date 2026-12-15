import { realpathSync } from "node:fs";
import { type ParseArgsOptionsConfig, parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

/** A failure `runMain` reports as a plain message (no stack) and turns into an exit code. */
export class Fail extends Error {
  constructor(
    message: string,
    readonly code = 1,
  ) {
    super(message);
  }
}

/** A bad command line. Printed with the usage line, exit code 2. */
export class UsageError extends Fail {
  constructor(message: string) {
    super(message, 2);
  }
}

type Options = ParseArgsOptionsConfig;

function usageLine(name: string, options: Options, positionals: string | undefined): string {
  const flags = Object.entries(options).map(([flag, spec]) =>
    spec.type === "string" ? `[--${flag} <value>]` : `[--${flag}]`,
  );
  return `usage: ${[name, ...flags, ...(positionals ? [positionals] : [])].join(" ")}`;
}

/**
 * The one place a script reads its flags. Strict: an unknown flag, a missing
 * value or a stray positional is a `UsageError`, so `--prdo` can no longer
 * quietly publish to dev. `positionals` is the usage text for positional
 * arguments (for example `"<title>..."`); leave it out to forbid them.
 */
export function parseCli<const O extends Options>(
  name: string,
  options: O,
  argv: string[],
  positionals?: string,
) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: positionals !== undefined, strict: true });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS")) {
      throw new UsageError(`${(e as Error).message}\n${usageLine(name, options, positionals)}`);
    }
    throw e;
  }
}

/** A numeric flag value, or `fallback` when the flag is absent. Anything but a positive integer is a usage error. */
export function intFlag(flag: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`--${flag} must be a positive integer, got "${value}"`);
  return n;
}

function isEntryPoint(meta: ImportMeta): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false; // an entry that is not a file on disk (a REPL, `node -e`) is not this module
  }
}

/**
 * Runs `main` only when its file is the one being executed, so a test or
 * another script can import `main` without side effects. The exit code is the
 * returned number, set on `process.exitCode` so buffered output still flushes.
 * This is the only place under `scripts/` that reads the process arguments.
 */
export async function runMain(
  meta: ImportMeta,
  main: (argv: string[]) => Promise<number | void> | number | void,
): Promise<void> {
  if (!isEntryPoint(meta)) return;
  try {
    const code = await main(process.argv.slice(2));
    if (typeof code === "number") process.exitCode = code;
  } catch (e) {
    if (e instanceof Fail) {
      console.error(e.message);
      process.exitCode = e.code;
    } else {
      console.error(e instanceof Error ? (e.stack ?? e.message) : e);
      process.exitCode = 1;
    }
  }
}
