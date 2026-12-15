import { join } from "node:path";
import { expect, it } from "vitest";

import { syncViolations } from "../questions/limits";
import { publishedOnly, readContentBank } from "./read";

// Publishing must never be refused by `questions:sync` for a row `validate` accepts:
// the backend runs this same function over every published row.
it("every published question passes the invariants questions:sync enforces", () => {
  const { questions } = readContentBank(join(import.meta.dirname, "..", "..", "..", "content", "questions"));
  const published = publishedOnly(questions);
  expect(published.length).toBeGreaterThan(100);
  expect(published.flatMap((q) => syncViolations(q).map((v) => `${q.id}: ${v}`))).toEqual([]);
});
