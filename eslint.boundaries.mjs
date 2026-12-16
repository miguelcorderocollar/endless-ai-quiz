/**
 * The import boundaries (the shared core, and Node-only code), on their own so
 * `src/lib/quiz/lintBoundary.test.ts` can load them without booting the whole
 * Next preset. `eslint.config.mjs` spreads `boundaryConfig` in.
 */

/**
 * The web is guest-only (#116, architecture section 3): no page, component or
 * library under `src/` may reach Convex. `src/lib` includes the modules the app
 * imports through `@shared`; they are framework-free already, and the app brings
 * its own Convex client in `apps/mobile`. `convex/values` stays allowed for
 * shared error shapes; the client and the generated API do not.
 * `no-restricted-imports` replaces, never merges, so every block below that
 * sets the rule for a tree under `src/` spreads this pattern in.
 */
const noConvexClient = {
  group: ["convex/react", "convex/react-*", "convex/browser", "convex/nextjs", "@convex-dev/*", "**/_generated", "**/_generated/*"],
  message: "The web is guest-only and makes no Convex call (#116). The app owns the Convex client.",
};

/**
 * The browser bundle carries no zod (#71): the zod 4 runtime was most of the
 * first-load chunk. `questions/schema.ts` is the zod schema, for Node and
 * Convex; the browser, the shared quiz core and the app read the question rows
 * through `questions/rowCheck.ts`, the categories from `questions/categories.ts`
 * and the source links from `questions/source.ts`. Importing the *types* of
 * `schema.ts` is free (they are erased), so only a value import is refused.
 * Tests and `schema.ts` itself may use zod.
 */
const noZod = [
  {
    group: ["zod", "zod/*"],
    message: "zod stays out of the browser bundle (#71). Use questions/rowCheck.ts to check a row.",
  },
  {
    group: ["**/questions/schema", "./schema"],
    allowTypeImports: true,
    message:
      "questions/schema.ts pulls zod into the bundle (#71). Take CATEGORIES from questions/categories, sourceHref from questions/source, a row check from questions/rowCheck; types are fine.",
  },
];

/** `no-restricted-imports` patterns for the Node-only boundary (see `nodeOnlyBoundaryConfig`). */
const nodeOnlyPatterns = [
  {
    group: ["fs", "fs/*", "path", "path/*", "child_process", "node:*"],
    message: "Node built-ins do not exist in the browser or on a phone. Read files in src/lib/content/ (scripts only).",
  },
  {
    group: ["**/lib/content", "**/lib/content/*", "../content", "../content/*"],
    message: "src/lib/content is Node-only (fs, child_process). The browser reads the bank through src/lib/questions/bankClient.",
  },
  noConvexClient,
];

/** `no-restricted-imports` patterns for the shared quiz core (see `quizBoundaryConfig`). */
const quizPatterns = [
  {
    group: ["react", "react/*", "react-dom", "react-dom/*"],
    message: "src/lib/quiz is shared with React Native and Convex: no React.",
  },
  {
    group: ["react-native", "react-native/*", "@react-native*", "@react-native-async-storage/*", "expo", "expo-*", "expo/*"],
    message: "src/lib/quiz is shared with the web and Convex: no React Native or Expo.",
  },
  {
    group: ["next", "next/*"],
    message: "src/lib/quiz is shared with React Native and Convex: no Next.",
  },
  noConvexClient,
];

/** @type {import("eslint").Linter.Config} */
export const nodeOnlyBoundaryConfig = {
  // Node-only code stays apart from the code a browser or a phone bundles
  // (#177). `src/lib/content/` reads `content/questions` with `fs` and
  // `child_process` and writes `public/bank.json`; it is for `scripts/*`,
  // `next.config.ts` and tests. The pages, the components and the shared
  // libraries the Expo app reaches through `@shared/*` may not import it, nor
  // `fs`, `path`, `child_process` or any `node:*` module. `apps/mobile` is not
  // linted by this config (see `ignores`), so
  // `src/lib/quiz/lintBoundary.test.ts` enforces the same rule there.
  // `src/lib/questions/bankClient.ts` is the browser's bank; it is allowed.
  files: [
    "src/components/**/*.{ts,tsx}",
    "src/app/**/*.{ts,tsx}",
    "src/lib/questions/**/*.{ts,tsx}",
    "src/lib/web/**/*.{ts,tsx}",
  ],
  rules: {
    "no-restricted-imports": ["error", { patterns: nodeOnlyPatterns }],
  },
};

/** @type {import("eslint").Linter.Config} */
export const quizBoundaryConfig = {
  // The shared game core (#104, architecture invariant 6). `src/lib/quiz/**`
  // is imported by the web app, the Expo app and Convex, so it may depend on
  // none of their frameworks. A React or `convex/_generated` import here would
  // compile in one app and break in another. `src/lib/quiz/lintBoundary.test.ts`
  // proves this rule fires.
  //
  // It also touches no browser global (#175): storage and the DOM belong to
  // the web adapters in `src/lib/web/`, and none of them exist on a phone or
  // in a Convex function.
  //
  // `src/lib/design/**` is the same kind of code (#148): the type and spacing
  // tokens both apps read, values and pure functions only.
  files: ["src/lib/quiz/**/*.{ts,tsx}", "src/lib/design/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-globals": [
      "error",
      ...["window", "document", "localStorage", "sessionStorage", "navigator"].map((name) => ({
        name,
        message: "src/lib/quiz is shared with React Native and Convex: no browser globals. Storage belongs in src/lib/web.",
      })),
    ],
    "no-restricted-imports": ["error", { patterns: quizPatterns }],
  },
};

/** @type {import("eslint").Linter.Config} */
export const convexBoundaryConfig = {
  // The rest of `src/lib` (answers, pwa, content, ...). The trees above carry
  // `noConvexClient` themselves.
  files: ["src/lib/**/*.{ts,tsx}"],
  ignores: ["src/lib/quiz/**", "src/lib/design/**", "src/lib/web/**", "src/lib/questions/**"],
  rules: {
    "no-restricted-imports": ["error", { patterns: [noConvexClient] }],
  },
};

/**
 * The zod rule (#71), laid over the two blocks above for their non-test files.
 * It repeats their patterns because `no-restricted-imports` replaces, never
 * merges; the tests and `schema.ts` keep the blocks above and may use zod.
 * @type {import("eslint").Linter.Config[]}
 */
export const noZodBoundaryConfig = [
  {
    files: [
      "src/components/**/*.{ts,tsx}",
      "src/app/**/*.{ts,tsx}",
      "src/lib/questions/**/*.{ts,tsx}",
      "src/lib/web/**/*.{ts,tsx}",
    ],
    ignores: ["**/*.test.{ts,tsx}", "src/lib/questions/schema.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [...nodeOnlyPatterns, ...noZod] }] },
  },
  {
    files: ["src/lib/quiz/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [...quizPatterns, ...noZod] }] },
  },
];

/** In the order `eslint.config.mjs` applies them. The first three cover disjoint files; the zod rule overrides them. */
export const boundaryConfig = [nodeOnlyBoundaryConfig, quizBoundaryConfig, convexBoundaryConfig, ...noZodBoundaryConfig];
