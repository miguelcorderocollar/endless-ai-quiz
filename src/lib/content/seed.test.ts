import { afterEach, describe, expect, it, vi } from "vitest";

const contacted: string[] = [];
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    constructor(url: string) {
      contacted.push(url);
    }
    action() {
      throw new Error("stop: the test never talks to a deployment");
    }
  },
}));

import { main } from "../../../scripts/seed.mts";
import { DEV_URL, PROD_URL, isProdUrl } from "../../../scripts/lib/deployments.mts";
import { Fail } from "../../../scripts/lib/cli.mts";

describe("isProdUrl", () => {
  it("recognises the production deployment however it is written", () => {
    for (const url of [PROD_URL, "https://moonlit-blackbird-812.convex.site", "HTTPS://Moonlit-Blackbird-812.convex.cloud/", "moonlit-blackbird-812.convex.cloud"]) {
      expect(isProdUrl(url)).toBe(true);
    }
  });

  it("does not flag dev, a preview or localhost", () => {
    for (const url of [DEV_URL, "https://other-name-123.convex.cloud", "http://127.0.0.1:3210"]) expect(isProdUrl(url)).toBe(false);
  });
});

describe("seed main", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses a production --url without --allow-prod, before it reads the bank or sends anything", async () => {
    const run = main(["--url", PROD_URL]);
    await expect(run).rejects.toThrow(Fail);
    await expect(run).rejects.toThrow(/production.*--allow-prod/s);
  });

  it("refuses a production CONVEX_URL from the environment the same way", async () => {
    vi.stubEnv("CONVEX_URL", PROD_URL);
    await expect(main([])).rejects.toThrow("--allow-prod");
  });

  it("lets --allow-prod through to the deployment, and a dev URL without it", async () => {
    contacted.length = 0;
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(main(["--url", PROD_URL, "--allow-prod", "--users", "1"])).rejects.toThrow("stop:");
    await expect(main(["--url", DEV_URL, "--users", "1"])).rejects.toThrow("stop:");
    expect(contacted).toEqual([PROD_URL, DEV_URL]);
    vi.restoreAllMocks();
  });
});
