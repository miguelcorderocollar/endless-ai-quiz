import { describe, expect, it } from "vitest";

import { DEV_DEPLOYMENT, PROD_DEPLOYMENT, releaseGuardProblem } from "../../app.config";

const dev = `https://${DEV_DEPLOYMENT}.convex.cloud`;
const prod = `https://${PROD_DEPLOYMENT}.convex.cloud`;

describe("releaseGuardProblem", () => {
  it("ignores builds that are not on EAS", () => {
    expect(releaseGuardProblem({})).toBeNull();
    expect(releaseGuardProblem({ EXPO_PUBLIC_CONVEX_URL: dev })).toBeNull();
  });

  it("accepts production on the production deployment", () => {
    expect(releaseGuardProblem({ EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_CONVEX_URL: prod })).toBeNull();
  });

  it("refuses production on dev or with no URL", () => {
    expect(releaseGuardProblem({ EAS_BUILD_PROFILE: "production", EXPO_PUBLIC_CONVEX_URL: dev })).toMatch(/production profile/);
    expect(releaseGuardProblem({ EAS_BUILD_PROFILE: "production" })).toMatch(/unset/);
  });

  it("refuses preview and development on the production deployment", () => {
    for (const profile of ["preview", "development"]) {
      expect(releaseGuardProblem({ EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_CONVEX_URL: prod })).toMatch(/must not point/);
      expect(releaseGuardProblem({ EAS_BUILD_PROFILE: profile, EXPO_PUBLIC_CONVEX_URL: dev })).toBeNull();
    }
  });
});
