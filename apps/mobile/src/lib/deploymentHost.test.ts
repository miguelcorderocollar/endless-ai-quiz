import { describe, expect, it } from "vitest";

import { isDevDeploymentUrl } from "./deploymentHost";

describe("isDevDeploymentUrl", () => {
  it("flags the dev deployment", () => {
    expect(isDevDeploymentUrl("https://careful-salmon-552.convex.cloud")).toBe(true);
  });
  it("does not flag production, which is also on convex.cloud", () => {
    expect(isDevDeploymentUrl("https://moonlit-blackbird-812.convex.cloud")).toBe(false);
  });
});
