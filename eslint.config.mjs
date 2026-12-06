import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    // `apps/mobile` is the Expo build of the same app (#18). It is a separate
    // package with its own tsconfig and its own `expo lint`; running the Next
    // rules over React Native sources reports noise, not defects. Its type
    // safety is covered by `npm run typecheck` inside apps/mobile.
    ignores: [".next/**", "node_modules/**", "scripts/.cache/**", "apps/**", "convex/_generated/**", "review/**", "playwright-report/**", "test-results/**"],
  },
  {
    // Node-only code stays apart from the code a browser or a phone bundles
    // (#177). `src/lib/content/` reads `content/questions` with `fs` and
    // `child_process` and writes `public/bank.json`; it is for `scripts/*`,
    // `next.config.ts` and tests. The pages, the components and the shared
    // libraries the Expo app reaches through `@shared/*` may not import it, nor
    // `fs`, `path`, `child_process` or any `node:*` module. `apps/mobile` is not
    // linted by this config (see `ignores`), so
    // `src/lib/questions/nodeBoundary.test.ts` enforces the same rule there.
    // `src/lib/questions/bankClient.ts` is the browser's bank; it is allowed.
    files: [
      "src/components/**/*.{ts,tsx}",
      "src/app/**/*.{ts,tsx}",
      "src/lib/questions/**/*.{ts,tsx}",
      "src/lib/web/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["fs", "fs/*", "path", "path/*", "child_process", "node:*"],
              message: "Node built-ins do not exist in the browser or on a phone. Read files in src/lib/content/ (scripts only).",
            },
            {
              group: ["**/lib/content", "**/lib/content/*", "../content", "../content/*"],
              message: "src/lib/content is Node-only (fs, child_process). The browser reads the bank through src/lib/questions/bankClient.",
            },
          ],
        },
      ],
    },
  },
  {
    // The shared game core (#104, architecture invariant 6). `src/lib/quiz/**`
    // is imported by the web app, the Expo app and Convex, so it may depend on
    // none of their frameworks. A React or `convex/_generated` import here would
    // compile in one app and break in another. `src/lib/quiz/lintBoundary.test.ts`
    // proves this rule fires.
    //
    // It also touches no browser global (#175): storage and the DOM belong to
    // the web adapters in `src/lib/web/`, and none of them exist on a phone or
    // in a Convex function.
    files: ["src/lib/quiz/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...["window", "document", "localStorage", "sessionStorage", "navigator"].map((name) => ({
          name,
          message: "src/lib/quiz is shared with React Native and Convex: no browser globals. Storage belongs in src/lib/web.",
        })),
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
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
            {
              group: ["convex/react", "convex/react-*", "convex/nextjs", "**/_generated", "**/_generated/*"],
              message: "src/lib/quiz is shared with both apps: no convex/_generated or Convex React bindings.",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
