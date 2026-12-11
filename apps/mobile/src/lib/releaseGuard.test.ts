import { describe, expect, it } from "vitest";

import type { ExpoConfig } from "expo/config";
import { DEV_DEPLOYMENT, PROD_DEPLOYMENT, applyVariant, releaseGuardProblem } from "../../app.config";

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

describe("applyVariant", () => {
  const base = {
    name: "Endless AI Quiz",
    slug: "endless-ai-quiz",
    scheme: "endlessai",
    ios: { bundleIdentifier: "com.endlessai.quiz" },
    android: { package: "com.endlessai.quiz", predictiveBackGestureEnabled: false },
  } as ExpoConfig;

  it("leaves every other build alone", () => {
    expect(applyVariant(base, undefined)).toBe(base);
    expect(applyVariant(base, "production")).toBe(base);
  });

  it("gives the development variant its own ids and keeps the rest", () => {
    const dev = applyVariant(base, "development");
    expect(dev.android?.package).toBe("com.endlessai.quiz.dev");
    expect(dev.ios?.bundleIdentifier).toBe("com.endlessai.quiz.dev");
    expect(dev.name).toBe("Endless AI Quiz (dev)");
    expect(dev.scheme).toBe("endlessai-dev");
    expect(dev.android?.predictiveBackGestureEnabled).toBe(false);
    expect(dev.slug).toBe("endless-ai-quiz");
  });
});
