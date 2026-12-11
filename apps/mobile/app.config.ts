import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Wraps `app.json`, which stays the source for everything static. This file
 * exists to run code at build time: EAS evaluates it before building.
 *
 * The guard below is the build-time check that an EAS profile and its Convex
 * deployment agree (#130). `EXPO_PUBLIC_CONVEX_URL` is inlined into the binary,
 * so a production build pointed at dev is a public app reading disposable data,
 * and a preview build pointed at prod lets testers write to the real backend.
 * `eas.json` sets the right URL per profile; this refuses the build when
 * something overrides it (a stray EAS environment variable, a local `.env`).
 *
 * It lives in this file because Expo's config loader does not resolve relative
 * TypeScript imports. It is pure and exported, so the root unit suite covers it
 * (`src/lib/releaseGuard.test.ts`).
 */

export const DEV_DEPLOYMENT = "careful-salmon-552";
export const PROD_DEPLOYMENT = "moonlit-blackbird-812";

export type BuildEnv = {
  EAS_BUILD_PROFILE?: string;
  EXPO_PUBLIC_CONVEX_URL?: string;
};

/** The problem with this build, or null when it is fine (or not an EAS build). */
export function releaseGuardProblem(env: BuildEnv): string | null {
  const profile = env.EAS_BUILD_PROFILE;
  // Not an EAS build (local Metro, `expo doctor`, tests): nothing is shipping.
  if (!profile) return null;
  const url = env.EXPO_PUBLIC_CONVEX_URL ?? "";
  if (profile === "production") {
    if (!url.includes(PROD_DEPLOYMENT)) {
      return (
        `The production profile must set EXPO_PUBLIC_CONVEX_URL to the ${PROD_DEPLOYMENT} ` +
        `deployment, got "${url || "(unset)"}". It is baked into the binary.`
      );
    }
    return null;
  }
  if (url.includes(PROD_DEPLOYMENT)) {
    return (
      `The ${profile} profile must not point at the production deployment ` +
      `(${PROD_DEPLOYMENT}); testers would write to real data.`
    );
  }
  return null;
}

/**
 * The development variant (docs/android-dev-loop.md, PR #209): its own Android
 * package, iOS bundle id, name and scheme, so a development build installs
 * beside the Play or preview build instead of replacing it (they are signed
 * differently, so Android would otherwise remove one to install the other).
 * Selected with `APP_VARIANT=development`; the `development` EAS profile sets it.
 */
export function applyVariant(config: ExpoConfig, variant: string | undefined): ExpoConfig {
  if (variant !== "development") return config;
  return {
    ...config,
    name: `${config.name} (dev)`,
    scheme: `${String(config.scheme)}-dev`,
    ios: { ...config.ios, bundleIdentifier: `${config.ios?.bundleIdentifier}.dev` },
    android: { ...config.android, package: `${config.android?.package}.dev` },
  };
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const problem = releaseGuardProblem({
    EAS_BUILD_PROFILE: process.env.EAS_BUILD_PROFILE,
    EXPO_PUBLIC_CONVEX_URL: process.env.EXPO_PUBLIC_CONVEX_URL,
  });
  if (problem) throw new Error(`[release guard] ${problem}`);
  return applyVariant(config as ExpoConfig, process.env.APP_VARIANT);
};
