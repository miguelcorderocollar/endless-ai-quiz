import tsParser from "@typescript-eslint/parser";
import reactHooks from "eslint-plugin-react-hooks";

/**
 * Lint for the Expo app (`npm run lint` in apps/mobile, and the root `verify`).
 * The root config ignores `apps/**` because the Next preset is noise on React
 * Native sources; what the app needs from a linter is the React hooks rules.
 *
 * This runs the root's ESLint, parser and react-hooks plugin on purpose, and not
 * `expo lint`/eslint-config-expo: the app is on TypeScript 7, which has no JS
 * compiler API for typescript-eslint to load, so a mobile-local ESLint cannot
 * parse TS. Types are checked by `npm run typecheck` in this package.
 */
export default [
  { ignores: ["node_modules/**", "android/**", "ios/**", ".expo/**", "dist/**"] },
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { "react-hooks": reactHooks },
    // The classic pair. The plugin's React Compiler rules (refs, set-state-in-effect)
    // flag React Native's `Animated.Value` in a ref and effect-driven loading, which
    // this app does on purpose and does not compile with React Compiler.
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "error" },
  },
];
