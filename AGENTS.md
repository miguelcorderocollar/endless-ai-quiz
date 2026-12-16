# Endless AI

Prototype of an endless AI quiz. Start here before changing code or questions.

The target architecture, and the reasons for it, are in `docs/architecture.md`.
Read it before changing Convex functions, the draw, auth or anything ranked.
Some code still predates that decision; the roadmap issues track the migration.

## Commands

- `npm run dev` starts the app.
- `npm run validate` checks every question for schema, unique ids, answer integrity, distractor shape, answer-length bias, and source grounding. A check that could not run (Wikipedia or a site was busy or slow) is the warning `unchecked`, not an error, but a live run that left any unchecked exits 1 ("validate INCOMPLETE") unless `--allow-unchecked`: re-run it.
- `npm run validate:offline` skips live Wikipedia and URL checks.
- `npm run typecheck` runs TypeScript.
- `npm run lint` runs ESLint.
- `npm run test` runs the unit tests (vitest). It is fast and deterministic on purpose (about 4 s on a 12-core laptop): no test sends hundreds of mutations, boots the Next ESLint preset or needs a per-test timeout above 5 s. Drive a limiter or clock directly instead (see `spendAnswerQuota` in `convex/hardening.test.ts`); script behaviour is tested in-process through `main(argv)`, never by spawning the script.
- `npm run test:e2e` runs the browser tests (Playwright). It builds the app and starts it on port 3210, so it needs no dev server running.
- `npm run test:all` runs both suites.
- `npm run build` builds the Next.js production app.
- `npm run verify` runs validate, typecheck, lint, the app's typecheck and lint (`check:mobile`), unit tests, build, and the browser suite.
- `npm run bundle:bank` regenerates `apps/mobile/assets/bank.json`, the bank baked into the APK. Like the web's `public/bank.json` it carries `version` and `generatedAt` and stores an `answerKey` and an encoded explanation instead of the plain answer (#105, `src/lib/questions/bankCodec.ts`). `npm run validate` fails when it drifts from `content/questions`, so a question change that does not reach the phone app fails the gate.
- `npm run assets:grain` regenerates `apps/mobile/assets/images/grain.png`, the film grain baked into the APK. Rarely needed; it only changes if the noise parameters in `scripts/lib/grain.mts` do. The same script used to emit the blob sprite for the `AmbientBackground` backdrop; that is gone from both apps, see `docs/native-parity.md`.
- `npm run assets:og` regenerates the link-preview card, `src/app/opengraph-image.png` (1200x630). Committed, not built; needs network for the Google Fonts. Only when the card's design changes.
- `npm run audit:phone` measures and screenshots the quiz, the reveal, the profile and the categories at the common phone sizes, whole and at browser-tab height, with the bank's longest real questions (#148). It drives a running production build (`npx next start -p 3261`): `-- --tag before|after` captures, `-- --compose` pairs them into `docs/screenshots/148/`. Local only, never in `verify`. See `docs/design/phone-scale.md`.
- `npm run dupe` finds near-duplicate questions (embeddings + Jev, issue #38). Needs `OPENROUTER_API_KEY` in `.env`. Costs ~$0.005 for the current bank and re-runs are free from the verdict cache. Writes `data/dupe/report.md`. Local only, never in CI.
- `npm run dupe:refresh` re-adjudicates every pair, ignoring the cache. Use after changing the definition or the pinned model.
- `npm run dupe:score` scores the reporting threshold against the hand-labelled pairs in `data/dupe/labelled.json`.
- `npm run dupe -- --offline` runs the embedding shortlist only, no network.
- `npm run loadtest` measures what a signed-in player costs on the Convex free tier (#103). It signs throwaway `loadtest-…@example.invalid` accounts up on **dev only** (it refuses production and any deployment it does not know, with no flag to override), plays them through `answers:submitBatch` and the profile's queries, and deletes them. It is a few hundred calls at `--players 20`, not a stress test: keep it that small. `--analyze` reads a `convex logs --jsonl` capture and prints per-session calls and database I/O. The procedure, and what the dashboard still has to confirm, are in `docs/load-test.md`.
- `npm run probe -- "Title" ...` inspects Wikipedia lead sections before authoring.
- `npm run review` builds `review/review.html`, a self-contained page for human review of draft questions (search, filter, per-ID verdicts). It also shows a `near-duplicate` flag when `npm run dupe` has run, read from `data/dupe/pairs.json`. It stays offline and keyless: the flags are whatever dupe already decided, never a fresh model call.
- `npm run review:serve` builds it and serves it at `http://localhost:8901/review.html`.
- `npx convex dev` syncs the backend to your dev deployment (watch mode); `npm run dev` is the frontend.
- `npx tsx scripts/publish.mts` syncs the validated bank to dev (`--prod` for prod, which asks you to type `prod`; `--yes` skips that for a script, `--force` lets `--prod` publish from a dirty tree, recorded as `<sha>-dirty`; dev only warns; `--check` is the read-only drift report). Details: `docs/deployment.md`.
- `npm start` inside `apps/mobile` runs the Expo app (issue #18). Copy `apps/mobile/.env.example` to `.env` and set `EXPO_PUBLIC_CONVEX_URL` first. It needs no Android SDK: Expo Go runs the JS and EAS Build compiles in the cloud.
- `npm run check:mobile` runs the native app's `typecheck` and `lint` (`npm --prefix apps/mobile run …`). `verify` and CI run it; the root `typecheck` skips the app, and the root `test` picks up only its pure helpers. The app lint is the react-hooks rules, run by the root's ESLint (`apps/mobile/eslint.config.mjs`), because the app's TypeScript 7 has no JS API for typescript-eslint. Typecheck needs `npm ci --prefix apps/mobile`; `npm test` does not.

## Scripts and content checks

- The validator's checks are pure modules in `src/lib/content/checks/*.ts`. Each
  takes questions (plus a fetched page or a `head` function where it needs the
  network) and returns `Finding[]` (`src/lib/content/finding.ts`).
  `scripts/lib/runChecks.mts` wires them to Wikipedia and the native bank file;
  `validate` prints the result and `review` flags questions from the same
  `Finding[]`. A new check goes in a new file there with a unit test, never into
  `validate.mts`.
- Every script exports `main(argv)` and runs it through `runMain` in
  `scripts/lib/cli.mts`, so importing a script has no side effects and a test
  can call it. Flags go through `parseCli` (`node:util` `parseArgs`, strict):
  an unknown flag is a usage error, not a silent no-op. `scripts/lib/cli.mts`
  is the only file under `scripts/` that reads `process.argv`.
- `publish`, `seed`, `dupe`, `dupe:score` and `simulate` read `content/questions`
  through `loadBankStrict` (`scripts/lib/content.mts`), which fails on a
  malformed file with its message. `validate` and `review` read it leniently,
  so they can report every file's errors as findings, and `bundle:bank` reads
  it through `readPublishedBank`. A malformed JSON file still crashes
  `validate` with a stack trace before its `schema` finding prints (#72).

## The native app (apps/mobile)

An Expo / React Native build of the same quiz, for issue #18. Read
`apps/mobile/README.md` before changing it. Two rules keep it honest:

- **The quiz logic is imported, never copied.** `src/lib/quiz/*`,
  `src/lib/questions/*` and `src/lib/answers/outboxCore.ts` are reached through
  the `@shared/*` alias, which is declared in `apps/mobile/tsconfig.json` (Expo's
  Metro reads its `paths`; vitest has the twin in `vitest.config.ts`). If you add
  a file under one of those, the native app can import it — do not fork it into
  `apps/mobile`. Storage is the only thing
  reimplemented, because localStorage and AsyncStorage are different stores. The
  replay rules are shared rather than ported on purpose: `outboxCore.ts` owns
  ordering, the cap, stop-at-first-failure and per-account attribution. Only the
  app has an adapter now: the web is guest-only and has no outbox (#116), but the
  core stays under `src/lib/answers` because the app reaches it from there.
- **The Convex api is the generated one (#183).** The app calls
  `api.answers.answer` and the rest from `@convex/_generated/api` (`@convex/*` in
  the same tsconfig) and derives the result types it stores with
  `FunctionReturnType` (`src/lib/apiTypes.ts`). Never declare a function
  reference by hand: a server `returns` change must be an app type error.
- **A release build bakes in its Convex URL.** `EXPO_PUBLIC_*` is inlined by
  Metro, so there is no runtime override: an APK pointed at the dev deployment
  is a public app reading disposable dev data. See `docs/deployment.md`.

`docs/native-parity.md` is the gap list between the two apps, and it is current
as of the parity pass. What is left: no automated UI coverage for the native
screens, no Android app shortcuts, and the distribution chart waiting on a real
population. Do not treat a passing native build as #18 being done.

The two generated native assets are committed and checked, not built per build:
`npm run bundle:bank` for the offline bank (and `npm run validate` fails when it
drifts) and `npm run assets:grain` for the film grain.

## Working the roadmap

The plan lives on the [Endless AI Roadmap](https://github.com/users/miguelcorderocollar/projects/8)
project. Its reasoning lives in `docs/architecture.md`.

- **Structure.** Work packages are issues labelled `epic` (WP0–WP8). Their
  tasks are sub-issues. Milestones are phases (Phase A, B, C, Parked). Order
  comes from GitHub's *blocked by* relationships, and each issue also lists
  them under **Dependencies**.
- **Picking work.** Take an issue with Status `Ready`, the earliest phase, then
  the highest priority. Before starting, confirm that every *blocked by* issue
  is closed. `owner-action` issues need the owner for an account, a payment or a
  setting: prepare everything else, then ask.
- **Starting.** Run `scripts/roadmap-status.sh <n> "In progress"`, comment the
  branch name on the issue, and branch as `wp<N>/<issue>-<slug>`.
- **While working.** Tick the **Scope** checkboxes as you go. If the scope has
  to change, edit the issue and explain why in a comment. Never drop or weaken
  an **Acceptance criteria** item silently. If one is wrong, say so on the issue
  and get it changed first.
- **Finishing.** Open a PR that says `Closes #<n>`. Its description has a
  **Validation** section with the evidence for every acceptance criterion, in
  order: command output, test names, screenshots or device notes, exactly as
  **How to validate** asks. Run `npm run verify`
  (it includes `npm run check:mobile`). Move the
  issue to `In review`, then to `Done` once merged.
- **Unblocking.** After closing an issue, check what it blocked. Any issue whose
  blockers are now all closed moves from `Backlog` to `Ready`. When the last
  sub-issue of an epic closes, verify the epic's **Done when** list and close
  the epic.
- **Coordination.** Delegation, model choice and the review loop are in
  `docs/agents/models.md`; reviewers follow `docs/agents/review.md`. UI and
  design PRs go to the owner with a preview link and screenshots.
- **Decisions.** A change to the architecture goes into `docs/architecture.md`
  first, in its own PR, and the affected issues are updated to match.

## Before you commit

`npm run verify` is the gate: validate, typecheck, lint, the app checks, unit tests, build, then
the browser suite. Run it whole rather than the parts you remember, so nothing
lands on `main` untested. A push to `main` deploys to production, so this is the
only check between the two.

First time on a machine, and after Playwright upgrades:

```bash
npx playwright install chromium   # browsers are not in the repo
```

Keep the browser suite worth running:

- Specs assert the shipped UI, so a change to markup is a change to the spec.
  The suite builds a production app itself and needs no dev server.
- Specs must never depend on dev or prod Convex, or on `content/questions`.
  They serve a seeded `/bank.json` (`seed()` in `e2e/fixtures.ts`, `DEFAULT_BANK`
  unless a spec passes its own) and cut Convex off on purpose, so the guest path
  with no backend is what runs on every pass. The one exception is the offline
  spec that pins the build's own `/bank.json` (`questions: null`); nothing else
  may play the real bank.
  If a spec starts passing for the wrong reason — for instance the real
  deployment answers a query — fix the fixture, not the assertion.
- `manifest.shortcuts` and the worker's `ROUTES` must agree; the PWA spec fails
  if they drift, because a shortcut to an un-cached route 404s offline.
- Bump `VERSION` in `public/sw.js` when the shell changes shape.

## Deployment

- Read `docs/deployment.md` before touching Convex, Vercel env vars, or the build command.
- Name the deployment before acting on it. Dev is `careful-salmon-552`, production is
  `moonlit-blackbird-812`, and `--prod` resolves from your CLI login rather than
  `.env.local`. Both answer, so say which one you mean.
- A push to `main` ships the whole `convex/` directory to production, so a staged change
  in any function file rides along with the one you meant to push.
- `content/questions/*.json` is the source of truth; Convex holds the published questions (one doc per questionId).
- Grading reads `questionKeys`, a slim derived table (answer, category, difficulty, status) that `questions:sync` and `prune` keep in step (#239). It falls back to `questions` while a key is missing, so it is safe to deploy first; run `npx tsx scripts/publish.mts` on each deployment afterwards to fill it (`questions:keysDrift` reads the gap). Never write a question row without going through `sync`.
- Backups and restore: `docs/backups.md`. Restore into dev only; never import into `moonlit-blackbird-812` without a written reason. Backup ZIPs hold user emails, so keep them under `/tmp`, never in the repo, and never as a plaintext artifact (the repo is public).
- Never commit `.env.local` (`CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`) or any deploy key.

## Content rules

- Curated questions live in `content/questions/*.json`.
- IDs are stable and use three-letter prefixes, for example `hst-0042`.
- `category` must use the exact schema key, for example `technology`, not `tech`.
- `answer` must match exactly one option.
- Every question needs an explanation.
- Length caps (#49), enforced by `npm run validate` as errors: question text
  200 characters, each option 80, explanation 500. They keep one question on
  one phone screen with all four options visible. `LENGTH_CAPS` in
  `src/lib/questions/schema.ts` is the single place they live.
- Prefer Wikipedia or primary sources. Use `"kind": "none"` only when no source exists, and make the explanation carry the teaching.
- Do not ship generated questions without `npm run validate` and a human read.
- `npm run validate` cannot see a reworded or cross-category repeat. Run
  `npm run dupe` before shipping a batch, then decide each pair it flags. Jev is
  calibrated, not correct, and a decision does not have to be human: the pairs are
  unambiguous once read side by side, so an agent can adjudicate and record the
  outcome. Two traps, both seen in this bank: a shared answer is not a shared fact,
  and a different fact in near-identical wording still reads as one question.
  Record every decision in `data/dupe/labelled.json` so `npm run dupe:score`
  keeps measuring the threshold honestly.
- **Deleting a question does not remove it from play.** Editing git is not a
  deploy. The pruned id stays `published` in Convex until you run
  `npx tsx scripts/publish.mts`, which is what calls `questions:prune`. Always
  run the publish step after a deletion, and confirm the row is `archived` before
  assuming the deletion shipped.

## Removing a duplicate

No Convex change is needed. Delete the question from
`content/questions/*.json`, then run `npx tsx scripts/publish.mts` (`--prod` for
prod). That step does two things: `questions:sync` upserts the current bank, then
`questions:prune` archives every published row whose id is no longer in it. Every
read path filters on `status === "published"`, so an archived row leaves the
playable set immediately. Ids are never reused, so the pruned id stays retired.

Pruning is a status change, not a delete. The row and its answer history stay in
the table, which is what you want if answers were recorded against that id.

To actually remove them, `npx convex run questions:purgeArchived '{"ids":[...]}'
` deletes only rows that are *already* archived, so it takes two publishes to
remove anything and a live question cannot be destroyed by one mistake. Verify
with `npx convex data questions --deployment dev --limit 400` that a row reads
`archived` before purging it.

Prefer rewording over deleting when one side carries more value (a better hook, a
harder difficulty, a category that needs the coverage). Delete when the two are
genuinely interchangeable. Of seven duplicates fixed in #38, three were deleted and
four reworded, so check both options before removing an id.

## Code rules

- Keep the quiz loop simple: no timer, immediate feedback, Learn when a source exists.
- Elo updates belong in shared quiz code so the UI and backend can reuse them.
- The web plays from the local bank (`PlayQuiz.tsx`): `playableBank` in
  `src/lib/quiz/localDraw.ts` is the one place that removes the done list and
  applies the filter. Everything read from `localStorage` (progress, filter,
  list and count caches) is validated on read and resets to a safe value; do not
  add a raw `JSON.parse(...) as T` read.
- **One name per bank module (#177).** `src/lib/questions/bankClient.ts` is the
  browser's bank: `loadBank()` fetches `/bank.json`, `loadedBank()` reads it
  synchronously. `src/lib/content/` is the Node side: `readContentBank()` reads
  `content/questions`, `bankBundle.ts` writes `bank.json`, `publishCheck.ts`
  checks Convex against it. Nothing in `src/lib/questions`, `src/lib/web`,
  `src/components`, `src/app` or `apps/mobile` may import `src/lib/content`, `fs`,
  `path`, `child_process` or `node:*` (ESLint, plus a scan of `apps/mobile/src`
  in `src/lib/quiz/lintBoundary.test.ts`). Every question the web plays carries
  its answer, so a pick is graded with `grade(question, picked)` and never waits.
- **No zod in the browser bundle (#71).** `src/lib/questions/schema.ts` (zod) is for
  Node, Convex and tests. Anything the web, `src/lib/quiz` or the app bundles takes
  `CATEGORIES` from `questions/categories.ts`, `sourceHref` / `sourceLabel` from
  `questions/source.ts`, and checks a question row with `questions/rowCheck.ts`, a
  hand-written twin of `questionSchema`. `src/lib/content/rowCheckParity.test.ts`
  runs both over the whole bank and every field pushed past each bound, so a rule
  changed in only one of them fails. ESLint refuses a value import of `schema` or
  `zod` there (types are fine). Change a rule in `schema.ts` and in `rowCheck.ts` together.
- **Security headers (#71).** `next.config.ts` sends the policy in
  `src/lib/deploy/securityHeaders.ts`: a CSP that names no origin (the web is
  guest-only and self-contained), no `unsafe-eval` in production, `frame-ancestors 'none'`,
  `nosniff`, `Referrer-Policy`, `Permissions-Policy`. `e2e/security-headers.spec.ts`
  checks the headers and that a full session raises no CSP violation. A new
  third-party origin (analytics, an image host) must be added there on purpose;
  a Vercel preview also allows the toolbar. See `docs/deployment.md`.
- **The landing page (`/landing`).** The promotional page linked from outside. Its
  words live in `src/lib/landing/copy.ts`; its numbers and sample questions come
  from the bank at build time (`src/lib/landing/facts.ts`, computed in
  `next.config.ts` and passed as the `LANDING_FACTS` env var, because pages may
  not read files). Never write a count into the copy. It is guest-only and
  self-hosted like the rest of the web, and it is not in the worker's `ROUTES`.
- **Sizes come from the scale (#148).** `src/lib/design/tokens.ts` holds the
  type steps, the named distances and the 44 px touch target; `@theme` in
  `src/app/globals.css` declares the same values and `tokens.test.ts` fails when
  they differ, so change both together. Use `text-body`, `text-option`,
  `text-title` and the rest, never `text-[…rem]` or a bare Tailwind size, outside
  the landing page. Anything tappable is 44 px each way: a button's own box, or
  `hit` around something drawn smaller. The question's size is
  `questionStep(text.length)` and the options' `optionDensity(options)`, pure
  functions of length, never a measurement of the screen. After a pick, Next and
  the verdict live in the bar pinned to the bottom of the screen (`Reveal.tsx`),
  and `e2e/phone-fit.spec.ts` fails if a question at every length cap pushes
  Next off any common phone size. The reasoning and the measurements are in
  `docs/design/phone-scale.md`.
- **Settings (#148).** `src/lib/quiz/settings.ts` is the model and sanitizer,
  `src/lib/web/settings.ts` the store (`endless-ai:settings:v1`). A new setting
  is a new field there, a row in `SettingsSection.tsx`, and a line in the
  privacy notice and `e2e/privacy.spec.ts`.
- Web progress is local only, because the web is guest-only (`docs/architecture.md`). Do not present it as an account, leaderboard, or shared result; accounts, server Elo and ranked play live in the app.
- **"Get the app" (#117).** The profile always notes that progress lives in this
  browser and rank in the app ("coming soon", linking to `/landing#apps`). The
  dismissible "Get the app" card (after ten answers, beside the install row)
  shows only when `GET_THE_APP.url` (`src/lib/web/getTheApp.ts`) is a real https
  store listing; it is `null` until the Play listing exists (#132), and then the
  card renders nothing and keeps no dismiss state. Never point it at an APK or
  a dead link.
- `src/lib/quiz` is the pure shared core: no framework import and no browser
  global (`window`, `document`, `localStorage`, `sessionStorage`, `navigator`),
  both enforced by ESLint and proven by `src/lib/quiz/lintBoundary.test.ts`.
  The progress model (`src/lib/quiz/progress.ts`) and `sanitizeFilter` live
  there, and so does the play session (#178): `src/lib/quiz/session.ts` is the
  reducer for pick, reveal, Next and resume, with `random` and `now` passed in.
  The web wires it in `src/lib/web/usePlaySession.ts` (seed, progress store,
  `quizSession`); `src/components/Quiz.tsx` only lays out `OptionList`,
  `Reveal`, `Masthead` and `useQuizKeyboard`. Buttons go through `Button` /
  `ButtonLink` (`src/components/Button.tsx`), and the end-state screens through
  `StatusFrame`. Web-only adapters (stores, caches, the play session) live in
  `src/lib/web/`, and every localStorage read and write goes through
  `src/lib/web/storage.ts` (`readJson(key, sanitize, fallback)`, `writeJson`,
  `removeKeys`), which owns the window guard and the swallow-on-failure.
- The web has no sign-in and no Convex client (#116). ESLint rejects a
  `convex/react`, `convex/browser` or `_generated` import under `src/app` and
  `src/components`, and `e2e/guest-only.spec.ts` fails on any request or socket
  to Convex during a full session. A player who signed in on the web before is
  told on the profile that the account lives in the app; their local progress
  and old tokens are left in place.
- Follow the invariants in `docs/architecture.md`: guests make zero Convex calls, the web never writes ranked state, nothing scans answer history during play, the server re-grades every pick, and feedback is local and instant.

## The installed app (PWA)

The app installs to the home screen from the browser and works offline. There is
no native wrapper and no app-store build. Two rules keep it honest:

- **`public/sw.js` caches the shell and the versioned bank, nothing else.**
  Documents are network-first, `/_next/static` is cache-first, and Convex,
  auth and RSC payloads are never touched. The only question data cached is
  `/bank.json` (#105): stale-while-revalidate, replaced only by a copy that
  parses as a bank, so offline plays the last good bank and a newer version
  lands on the next launch. Any other cached question set (a Convex draw, a
  page of questions) is a bug, not a feature.
  The caches are bounded (#70). Cache-first applies only to `/_next/static/`
  and `/icons/`: a `.json` or `.txt` anywhere else goes to the network, never
  to a cache. Shell entries are keyed by pathname, so a query string or a
  tracking parameter never adds one. The asset cache is pruned on `activate` to
  the chunks the fresh shell references, and capped between activations.
  `src/lib/pwa/sw.test.ts` runs the shipped `public/sw.js` in a `vm` sandbox, so
  a change to the policy is a change to that test. `manifest.shortcuts` and
  `ROUTES` are checked there as well as in the PWA spec.
- **Bump `VERSION` in `public/sw.js` when the shell changes shape.** It is
  served from `public/`, so Next never fingerprints it and a deploy will not
  retire the old caches on its own. Anything added to `ROUTES` (which the
  manifest shortcuts point at) has to be reachable offline.

Registration and the update checks (on `visibilitychange` and hourly) live in
`src/lib/pwa/register.ts`. `beforeinstallprompt` is caught by an inline script
in `layout.tsx` (`src/lib/pwa/earlyPrompt.ts`), because it can fire before
hydration and fires once. The manual install copy depends on the browser
(`detectInstallGuide` in `install.ts`).

The install banner waits for ten answered questions and remembers a refusal.
The profile always keeps a way in. `src/lib/pwa/install.ts` holds the platform
branches and is unit-tested; `e2e/pwa.spec.ts` covers the wiring. Both e2e and
the offline quiz run against a seeded bank with Convex cut off, so they exercise
the guest path on every run instead of only when the network happens to be gone.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
