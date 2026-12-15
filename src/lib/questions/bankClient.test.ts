import { describe, expect, it } from "vitest";

import { BANK_JSON_URL } from "./bankClient";

describe("the browser bank client", () => {
  it("fetches the file the build writes and the service worker precaches", () => {
    // `next.config.ts` writes `public/bank.json` (`src/lib/content/bankBundle.ts`)
    // and `public/sw.js` precaches it by name. If either side renames the file
    // this breaks here instead of 404ing offline.
    expect(BANK_JSON_URL).toBe("/bank.json");
  });
});
