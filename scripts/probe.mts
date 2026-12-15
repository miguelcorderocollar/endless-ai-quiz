import { parseCli, runMain } from "./lib/cli.mts";
import { resolveIntros } from "./lib/wikipedia.mts";

/** npm run probe -- "Title" ...: prints each Wikipedia lead before you author from it. */
export async function main(argv: string[]): Promise<void> {
  const { positionals: titles } = parseCli("probe", {}, argv, "<title>...");
  const results = await resolveIntros(titles);

  for (const title of titles) {
    const result = results.get(title);
    if (!result) console.log(`\n### ${title}\n  -> NOT RESOLVED`);
    else if (!result.ok) console.log(`\n### ${title}\n  -> ${result.reason}`);
    else console.log(`\n### ${result.title}\n${result.intro.split("\n")[0]!.slice(0, 460)}`);
  }
}

await runMain(import.meta, main);
