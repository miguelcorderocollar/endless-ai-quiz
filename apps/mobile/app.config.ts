import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Wraps `app.json`, which stays the source for everything static. This file
 * exists to run code at build time: EAS evaluates it before building a binary
 * and before publishing an update.
 *
 * The guard below checks that the target (an EAS build profile, or an update
 * target) and its Convex deployment agree (#130). `EXPO_PUBLIC_CONVEX_URL` is
 * inlined into the bundle, so a production build or update pointed at dev is a
 * public app reading disposable data, and a preview one pointed at prod lets
 * testers write to the real backend.
 *
 * - Builds: `eas.json` names an EAS environment per profile (`environment`),
 *   which holds the URL; `EAS_BUILD_PROFILE` is set on the builder.
 * - Updates: `eas update` reads no profile and sets no `EAS_BUILD_PROFILE`, so
 *   `npm run update:preview|production` set `EXPO_UPDATE_TARGET` and pass
 *   `--environment`. A bare `eas update` is refused (`updateCommand`).
 * - Local `npm run build:apk` / `expo run:android --variant release` are NOT
 *   guarded (no EAS env): never distribute their output.
 *
 * It lives in this file because Expo's config loader does not resolve relative
 * TypeScript imports. It is pure and exported, so the root unit suite covers it
 * (`src/lib/releaseGuard.test.ts`).
 */

export const DEV_DEPLOYMENT = "careful-salmon-552";
export const PROD_DEPLOYMENT = "moonlit-blackbird-812";

export type BuildEnv = {
  EAS_BUILD_PROFILE?: string;
  /** Set by `npm run update:*`: the channel and environment being published. */
  EXPO_UPDATE_TARGET?: string;
  EXPO_PUBLIC_CONVEX_URL?: string;
  APP_VARIANT?: string;
  /** True when this config is evaluated by `eas update`. */
  updateCommand?: boolean;
};

/** The problem with this build or update, or null when it is fine (or nothing ships). */
export function releaseGuardProblem(env: BuildEnv): string | null {
  const profile = env.EAS_BUILD_PROFILE ?? env.EXPO_UPDATE_TARGET;
  if (!profile) {
    if (env.updateCommand) {
      return (
        "Run `npm run update:preview` or `npm run update:production` in apps/mobile, " +
        "not `eas update` directly: an update reads no build profile, so nothing else " +
        "would stop it shipping the wrong Convex URL."
      );
    }
    // Local Metro, `expo doctor`, tests, local gradle builds: nothing is shipping.
    return null;
  }
  const url = env.EXPO_PUBLIC_CONVEX_URL ?? "";
  if (profile === "production") {
    if (env.APP_VARIANT === "development") {
      return "The production profile must not use APP_VARIANT=development (com.endlessai.quiz.dev).";
    }
    if (!url.includes(PROD_DEPLOYMENT)) {
      return (
        `The production profile must set EXPO_PUBLIC_CONVEX_URL to the ${PROD_DEPLOYMENT} ` +
        `deployment, got "${url || "(unset)"}". It is baked into the bundle.`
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
    EXPO_UPDATE_TARGET: process.env.EXPO_UPDATE_TARGET,
    EXPO_PUBLIC_CONVEX_URL: process.env.EXPO_PUBLIC_CONVEX_URL,
    APP_VARIANT: process.env.APP_VARIANT,
    updateCommand: process.argv.includes("update"),
  });
  if (problem) throw new Error(`[release guard] ${problem}`);
  return applyVariant(config as ExpoConfig, process.env.APP_VARIANT);
};
