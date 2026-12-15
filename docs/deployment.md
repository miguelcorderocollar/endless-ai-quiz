# Deployment: Convex + Vercel

Source: [Convex Vercel hosting](https://docs.convex.dev/production/hosting/vercel.md),
[Multiple deployments](https://docs.convex.dev/production/multiple-deployments.md).
Convex CLI `1.46.0`, Vercel project `endless-ai` (`https://endless-ai-quiz.vercel.app`).

## Deployment identities

Name the targets before running a command against one. Most incident reports
here are a command aimed at the wrong backend, and both backends answer.

| Target | Name | How it is selected |
| --- | --- | --- |
| Convex dev | `careful-salmon-552` | `CONVEX_DEPLOYMENT` in `.env.local` |
| Convex production | `moonlit-blackbird-812` | `--prod`, or the `CONVEX_DEPLOY_KEY` in Vercel |
| Vercel production | `endless-ai` at `https://endless-ai-quiz.vercel.app` | builds `main` |
| Convex project | `mikelon797:ai-endless-quiz` | `npx convex login` |

`npx convex run ... --prod` resolves the production deployment from your CLI
login, not from `.env.local`, which only ever points at dev. Outside a checkout
with an `.env.local` (a fresh worktree) `--prod` fails with "No CONVEX_DEPLOYMENT
set"; pass `--deployment <name>` from the table above instead. There is no
read-only command that lists deployments, so confirm with a harmless call before
acting:

```bash
npx convex run questions:publishedList '{}' --prod   # read-only
```

### Backend environment variables

`ADMIN_EMAILS` (comma-separated) is declared in `convex/convex.config.ts` and read
through the typed `env` export of `convex/_generated/server`. It is optional:
unset or empty means nobody is granted the admin role, and the deploy still
succeeds, so check it with `npx convex env list --deployment <name>` after a
change. The auth variables (`JWKS`, `JWT_PRIVATE_KEY`, `SITE_URL`) are read by
the auth library from `process.env` and are deliberately not declared.

`GOOGLE_ID_TOKEN_AUDIENCES` (#112) is declared the same way. It is a
comma-separated list of the Google OAuth client ids whose ID tokens the
`google-id-token` provider accepts: the web client id, and the iOS one later.
Unset means native Google sign-in refuses every token, which is the state of
both deployments until #113. The setup is in [`auth-google.md`](auth-google.md).

## Mental model

| Piece | What it is | Command |
| --- | --- | --- |
| Convex **dev** deployment | Personal cloud backend per developer. `npx convex dev` pushes `convex/` code there and watches. | `npx convex dev` |
| Convex **production** deployment | The live backend. Only updated by `npx convex deploy` (locally or from Vercel CI). Dashboard edits need confirmation. | `npx convex deploy` |
| Convex **preview** deployments | One throwaway backend per branch, auto-created by `npx convex deploy` when `CONVEX_DEPLOY_KEY` is a preview key. Expire after ~5 days. | automatic in CI |
| Vercel Production | Builds `main`, runs `convex deploy` first, then Next.js build against the prod backend. | `git push` |
| Vercel Preview | Builds each PR against its own Convex preview backend. | open a PR |

The question bank stays in git (`content/questions/*.json` = source of truth).
Convex holds the **published questions** (one doc per stable questionId).
The app plays from Convex.

## Local development

Prerequisites: `npx convex login` once (token lives in `~/.convex/`, never in the repo).

```bash
npx convex dev --once        # one-shot sync: pushes schema/functions, regenerates convex/_generated
npx convex dev               # watch mode (leave running in one terminal)
npm run dev                  # Next.js in another terminal
```

`npx convex dev` writes `.env.local` with `CONVEX_DEPLOYMENT` and
`NEXT_PUBLIC_CONVEX_URL`. Both are gitignored (`.env*` in `.gitignore`).
Never commit them, never put them in `.env.example` with real values.

`convex/_generated/` is generated code. It is committed so Vercel typechecks,
but never hand-edit it — `convex dev` / `convex deploy` regenerate it.

## Content publish pipeline (issue #27)

```bash
npm run validate                  # must pass before anything ships
npx tsx scripts/publish.mts       # syncs the bank to dev
npx tsx scripts/publish.mts --prod  # syncs the bank to prod, after you type "prod"
```

Flags: `--yes` skips the production prompt (the only way to publish `--prod` from a
script or CI; without a terminal the prompt refuses). `--force` lets `--prod` publish
from a dirty tree (dev only warns). `--check` (with `--prod`, or `CONVEX_CHECK_URL`) is the read-only drift
report below and never calls the CLI.

Rules:

- **A deletion is not live until you publish.** Removing an id from
  `content/questions/*.json` leaves it `published` in Convex, so it stays in the
  playable set. `questions:prune` (which `publish.mts` calls after `questions:sync`)
  is what archives it. Always publish after deleting, then confirm the row reads
  `archived`. Git looking correct proves nothing here.
- Prune is a status change, not a delete: the row and its answer history stay, so
  answers already recorded against a retired id are not orphaned.
- Hard delete is opt-in and two-step: `questions:purgeArchived` refuses anything not
  already `archived`, so a live question cannot be destroyed by one mistake. Check
  `npx convex data questions --deployment <dev|prod> --limit 400` first. `publish.mts`
  never calls it.
- Publish to production only from a clean tree. `publish.mts --prod` refuses
  uncommitted changes to tracked files, and new files under `content/` or
  `convex/`, unless `--force`. Dev only warns, since it is disposable. Either way a
  dirty publish records `<sha>-dirty` as the commit on each row it writes.
- A bank with a published id used twice is refused before anything is written (the
  two rows could land in different batches, and sync would overwrite one).
- `--prod` shows the target, the diff (`+added ~changed -removed`) and the commit,
  then needs the word `prod` typed. A bank that already matches the target prompts
  for nothing and writes nothing.
- Sync is idempotent per `questionId`: it inserts new rows and patches changed ones.
  It never archives; `questions:prune` archives published rows removed from git
  (`publish.mts` runs it last). Adding one question costs one write.
- Publishing is not atomic. Rows go up in a few size-packed `convex run` calls
  (about 64 KB of JSON each, since `convex run` takes its arguments as a single argv
  string), so a failure leaves the target partly synced. The error says which batch
  failed and that prune has not run; re-run the same command, because sync leaves
  rows already written alone.
- `questions:sync` itself refuses a batch whose rows break the invariants `validate`
  enforces (four options, an answer among them, the `LENGTH_CAPS` limits, a unique
  id), so a hand-run `npx convex run questions:sync` cannot bypass the gate. Nothing
  in a refused batch is written.
- **`questionKeys` (#239).** Grading reads a slim row per question (answer, category,
  difficulty, status and the `questions` row it points at), not the whole question.
  `questions:sync` and `questions:prune` keep that table in step, and `purgeArchived`
  deletes a purged question's key. The table is additive and derived: a deployment
  without keys still grades correctly, from `questions`, so it can ship before anyone
  publishes. Run `npx tsx scripts/publish.mts` on each deployment after the change
  deploys (dev, then prod) to fill it: a bank that already matches is not skipped
  while `questions:keysDrift` reports keys missing or stale, and the run says
  `grading keys +N`. `npx convex run questions:keysDrift '{}'` reads the drift
  (`missingOrStale`, `extra`); both are 0 when it is filled. `--check` compares
  questions only, and never reads keys: it cannot see a missing one.
- The diff against the target (all fields, answers included) short-circuits unchanged
  banks: no write at all, once the keys are in step too.
- Only `status: "published"` questions ship.
- Writes go through the internal `questions:sync` mutation via authenticated
  `npx convex run`, so publishing needs CLI login — the shipped client cannot
  write questions.

## Vercel wiring (one-time setup, then automatic)

Production:

1. Vercel → endless-ai → Settings → Build & Development → Build Command:
   `npx convex deploy --cmd 'npm run build'`
2. Convex dashboard → production deployment → Settings → generate a
   **Production** deploy key (`deployment:deploy` permission).
3. Vercel → Environment Variables → `CONVEX_DEPLOY_KEY` = that key,
   **Production only**.
4. `git push` to `main` → Vercel runs `convex deploy` (pushes backend to prod,
   exposes the prod URL to the build as `NEXT_PUBLIC_CONVEX_URL`), then builds.

Preview (per PR):

1. Convex dashboard → project Settings → generate a **Preview** deploy key.
2. Vercel → `CONVEX_DEPLOY_KEY` = that key, **Preview only**.
3. Optional: append `--preview-run '<fn>'` to seed fresh preview backends.

Steps 1-2 are not done yet. Until they are, previews fall back to the dev
backend (see below) rather than failing to build, which is enough to test a
frontend change from a phone.

Do not set `NEXT_PUBLIC_CONVEX_URL` manually in Vercel for production —
`convex deploy` provides it to the build. If the frontend ever needs a
differently named var, pass `--cmd-url-env-var-name <NAME>`.

## Previews only for UI work (`ignoreCommand`)

The Hobby plan allows 100 Vercel deployments a day, and agents push often, so
on 2026-12-06 previews used up the quota and blocked three production deploys.
The `ignoreCommand` therefore builds a **preview** only when the branch starts
with `ui/` or the commit message contains `[preview]`. Production builds are
unaffected. UI and design PRs (the ones the owner reviews on a preview) use a
`ui/<issue>-<slug>` branch; any other PR can ask for one preview by pushing a
commit whose message contains `[preview]`.

That was not enough: a build the ignore step skips still counts as a
deployment, and a night of parallel agents used the quota up again, so
`vercel.json` also sets `git.deploymentEnabled` to `false` for the branch
prefixes agents and bots push to (`wp*/**`, `content/**`, `t3/**`, `fix/**`,
`docs/**`, `dependabot/**`, `codex/**`, `claude/**`). Pushes to those
branches create no deployment at all, so `[preview]` only works on a branch
outside them. No pattern may match `main` or `ui/**`: production and UI
previews must keep deploying (`src/lib/deploy/vercelConfig.test.ts` checks it).

## Skipping builds for non-app pushes (`ignoreCommand`)

`vercel.json` sets `ignoreCommand` to `bash scripts/vercel-ignore.sh`, so a
push that only touches `docs/`, `data/`, or any `*.md` cancels instead of
building. The logic lives in the script because Vercel's schema caps
`ignoreCommand` (and `buildCommand`) at 256 characters; an inline command over
the cap failed every deployment, production included, until it was moved
(`src/lib/deploy/vercelConfig.test.ts` now checks the lengths). The core of it:

```
git diff --quiet "${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}" HEAD -- . \
    ':(exclude)docs' ':(exclude)data' ':(exclude)*.md'
```

Exit-code semantics are inverted from intuition: **exit 0 skips the build**
(the deployment ends as `CANCELED`), **exit 1 builds**. The diff anchor is
`VERCEL_GIT_PREVIOUS_SHA`, the last *successful* deployment for this branch —
Vercel exposes that variable only because an ignore step is set — so a push of
several commits is judged against the last shipped state instead of only the
tip commit's own diff. On a branch's first deployment the variable is empty and
the command falls back to `HEAD^`; if git itself errors, the exit code is ≥1,
which builds. Every failure mode builds rather than skips.

Two things to know:

- **Canceled builds still count** against the deployment quota and concurrent
  build slots. This saves the `convex deploy` + Next build time, not quota.
- **`content/` is deliberately not excluded.** Nothing in the build reads it on
  `main` today — the bank reaches Convex through `scripts/publish.mts`, not
  Vercel — but the offline bank bundle on the `pwa-offline-outbox` branch
  (`src/lib/content/bankBundle.ts`, generated from `content/` inside
  `next.config.ts`) makes `content/` a build input: skipping a content-only
  push there would ship a stale offline bank. If that stops being true,
  change the pathspec in `vercel.json`, not the dashboard — the file is the
  reviewed source of truth for this command.

## Preview builds without a preview backend

`buildCommand` in `vercel.json` is a three-way branch, because the two Vercel
environments have different jobs:

| Environment | `CONVEX_DEPLOY_KEY` | What builds |
| --- | --- | --- |
| Production | set (prod key) | `convex deploy` then Next.js, against the prod backend |
| Production | **missing** | build fails on purpose, rather than shipping a frontend with no backend |
| Preview | set (preview key) | `convex deploy` mints a throwaway preview backend per branch |
| Preview | **missing** | plain `npm run build` against `NEXT_PUBLIC_CONVEX_URL` from the environment, which points at **dev** |

That last row is the useful one. It means any PR gets a buildable, phone-
testable URL with no dashboard work.

Since #116 the web makes no Convex call at all: there is no web sign-in, no
Convex client in the bundle, and play reads only the static `/bank.json`. So
`NEXT_PUBLIC_CONVEX_URL` no longer reaches the browser and a web preview writes
nothing to any backend. The deploy key is still what ships `convex/` (the app's
backend) on a push to `main`, so the build branch above stays as it is.

Setting the Preview env var:

```bash
vercel env add NEXT_PUBLIC_CONVEX_URL preview "" --value <dev convex url>
vercel env ls    # confirm which environment each key is scoped to
```


## Security headers (#71)

Every response, public files and `public/sw.js` included, carries a CSP,
`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` and
`frame-ancestors 'none'` (with `X-Frame-Options: DENY` for old browsers).

- **Where.** The policy is `src/lib/deploy/securityHeaders.ts`; `headers()` in
  `next.config.ts` applies it to `/:path*`. It is a pure module with unit tests
  (`securityHeaders.test.ts`), and `e2e/security-headers.spec.ts` checks the
  headers on the built app and that a full session raises no CSP violation.
- **What it allows.** Only the page's own origin. The web is guest-only and
  self-contained: the bank is its own `/bank.json`, `next/font` self-hosts the
  fonts, and no Convex origin is named (`e2e/guest-only.spec.ts` also treats a
  blocked Convex call as a failure). `script-src` keeps `'unsafe-inline'` for
  Next's inline bootstrap scripts on the prerendered pages; `'unsafe-eval'` is
  never in a production policy.
- **Adding an origin** (analytics, an image host, a font service): add it to the
  one directive that needs it in `contentSecurityPolicy`, extend
  `securityHeaders.test.ts` (the test that says "names no other origin" must
  change on purpose), run `npm run test:e2e`, and say why in the PR. Do not widen
  `default-src`.
- **Previews.** On a Vercel preview (`VERCEL_ENV=preview`) the policy also
  allows the Vercel toolbar and comments, from the origins Vercel documents
  (`https://vercel.live`, `wss://ws-us3.pusher.com`, `https://vercel.com`,
  `https://assets.vercel.com`, per directive; see
  [Managing the visibility of the Vercel Toolbar](https://vercel.com/docs/vercel-toolbar/managing-toolbar)),
  so the owner can review UI work there. Production and every local build keep
  the strict policy. `next dev` additionally gets script eval and a websocket
  for hot reload.
- **Checking.** Locally, `npm run build && npx next start -p 3000`, then
  `curl -I http://127.0.0.1:3000/`. After a deploy, `curl -I` the production URL.

## Useful commands

```bash
npx convex dashboard                          # open backend in browser
npx convex data answerEvents --deployment dev # peek at a table (dev only)
npx convex logs                               # tail function logs
npx convex env list                           # backend env vars
vercel env ls                                 # frontend env vars
vercel ls                                     # recent deployments
gh issue list --repo miguelcorderocollar/endless-ai --state open
```

## What a push actually ships

`git push` to `main` sends **every** file under `convex/` to production, because
Vercel's build command is `npx convex deploy --cmd 'npm run build'`. It does not
push uncommitted work, so a half-finished function only reaches prod if it was
committed. Conversely, `npx convex dev --once` and `npx convex deploy` both send
the whole directory, so stray staged changes in other `convex/` files ride along
with the one you meant to ship.

Two consequences worth remembering:

- A new mutation is available on prod as soon as a commit that adds it lands on
  `main`. You do not need a separate deploy step, and you cannot deploy it alone.
- `npx convex deploy` prompts before pushing to production. In a non-interactive
  shell it refuses rather than guessing, which is the behaviour you want. Run it
  from a terminal when you mean it.

`publish.mts` is content only. It never calls `convex deploy`, so publishing the
bank does not move backend code.

## The native build (`apps/mobile`, issue #18)

**Publish the bank before shipping an app bank that adds questions (#106).** The app plays from its bundled `bank.json` and sends signed-in answers to Convex, which re-grades them. A question Convex does not know is rejected as `Unknown question.` and dropped by the outbox, so run `npx tsx scripts/publish.mts --prod` before releasing an APK whose bank has new ids.

A third target, and the only one whose backend URL cannot be changed after the
fact. Add it to the identities table when it actually ships:

| Target | How the backend is selected |
| --- | --- |
| Expo dev build | `EXPO_PUBLIC_CONVEX_URL` in `apps/mobile/.env` (gitignored) |
| Play release | inlined at build time by Metro — **there is no runtime override** |
| Remote bank (optional, #105) | `EXPO_PUBLIC_BANK_URL`, the production web's `/bank.json`; unset means the bundled bank only |

`EXPO_PUBLIC_*` is a string-substituted constant, not a read at launch. Once an
APK is built, the Convex deployment is part of the binary, and shipping a
corrected one means shipping a new build. So a release profile must set
`EXPO_PUBLIC_CONVEX_URL` to the **production** host (`moonlit-blackbird-812`),
not the dev one — an APK pointed at `careful-salmon-552` is a public app reading
and writing dev data that a later deploy can erase. `apps/mobile/src/lib/backend.ts`
logs an error when a non-`__DEV__` bundle carries the dev deployment (`careful-salmon-552`; production is on `.convex.cloud` too, so the check matches the name), which
is a runtime console message on the device — not a build failure, so it catches
the mistake in review and on-device logs rather than at build time.

### Build profiles, versions and updates (#130)

`apps/mobile/eas.json` has three profiles. Each sets `EXPO_PUBLIC_CONVEX_URL` and
an update `channel` itself, so a profile never inherits a backend:

| Profile | Artifact | Convex | Channel |
| --- | --- | --- | --- |
| `development` | dev-client APK | `careful-salmon-552` | `development` |
| `preview` | release APK, internal distribution | `careful-salmon-552` | `preview` |
| `production` | AAB for Play | `moonlit-blackbird-812` | `production` |

`EXPO_PUBLIC_CONVEX_URL` is not in `eas.json`: it lives in the EAS environments
(`development`, `preview`, `production`), and each build profile names its
`environment`. An update is different: `eas update` reads no profile, takes only
the environment named by `--environment` plus any local `.env`, and sets no
`EAS_BUILD_PROFILE`. So updates go through `npm run update:preview` and
`npm run update:production` in `apps/mobile`, which pass `--channel X
--environment X` and set `EXPO_UPDATE_TARGET=X`.

`app.config.ts` runs when EAS evaluates the project, for builds and updates, and
throws if `production` does not carry the production URL, if another profile or
update target carries it, if `production` uses `APP_VARIANT=development`, or if
it is evaluated by a bare `eas update`. The URL is public client config, not a
secret (`EXPO_PUBLIC_*` variables cannot be secret). Not guarded: local `npm run
build:apk` and `expo run:android --variant release` have no EAS environment, so
their output must never be distributed.

The `development` profile sets `APP_VARIANT=development`, which gives it its own
application id `com.endlessai.quiz.dev`, name "Endless AI Quiz (dev)" and scheme
`endlessai-dev`, so it installs beside the Play or preview build. `npm run android`
and `npm run start:dev` set it too, so the dev client and Metro agree on the
scheme. Google sign-in needs its own Android OAuth client for the `.dev` package
(package name plus SHA-1) and redirect scheme (#112). This is a separate commit
and can be reverted.

**Versions.** `cli.appVersionSource` is `remote`: EAS stores the Android
`versionCode` and `preview` and `production` use `autoIncrement`, so it rises on
every build and a newer APK installs over an older one. `version` in `app.json` is
the user-facing version, bumped by hand per release. **Runtime version:**
`policy: "appVersion"`, so the runtime version equals `version` and an update
reaches only builds of that `version`. The rule that keeps it safe: *any change to
native code or a native dependency needs a `version` bump and a new build*;
`eas update` is for JS and assets only. (`fingerprint` would detect that
automatically, but Expo still calls it experimental in the deploy guide.) The
minimum-supported-version gate (#131) should compare `version`, which the app can
read at runtime; `versionCode` cannot be read without `expo-application`.

**Updates.** `npm run update:<preview|production>` (`eas update --channel X --environment X`) publishes the JS bundle to the
branch of the same name, and builds on that channel fetch it on launch. Production
fixes ship with `npm run update:production -- --message "..."` (in `apps/mobile`) and apply on the next cold start.
Roll back with `eas update:republish` of the previous update, or `eas update:rollback`.

**Owner steps** (these need the Expo account; an agent does not run them):

0. Create three EAS environments (`eas env:create` or the dashboard), each with
   `EXPO_PUBLIC_CONVEX_URL`, visibility "plain text": `development` and
   `preview` = `https://careful-salmon-552.convex.cloud`, `production` =
   `https://moonlit-blackbird-812.convex.cloud`.

1. `npx expo install expo-updates` in `apps/mobile`, commit the lockfile. Until
   then `runtimeVersion` and `updates.url` are inert.
2. `eas login`. The project id is already in `app.json` (`extra.eas.projectId`),
   so `eas init` is not needed unless the project is not on the account.
3. Seed the version counter: `eas build:version:set -p android` to the highest
   `versionCode` ever installed (the side-loaded APK is 1).
4. `eas build -p android --profile production`: the AAB (acceptance 1).
5. `eas build -p android --profile preview`, install it, change JS, then
   `npm run update:preview -- --message "..."` and relaunch twice (acceptance 2).
6. Paste the build and update links in the PR for #130.

Nothing else about the native app is a deployment concern: EAS Build compiles in the
cloud, so there is no Android SDK on this machine and no native folder to
commit. The Play listing itself is the $25 account plus the content rating and
data safety forms, and none of that is set up yet.

## Backups and restore (#102)

Production is backed up weekly by `.github/workflows/backup.yml` as an
**encrypted** artifact (the repo is public, so a plaintext ZIP would be
downloadable by anyone). Restore only into **dev** (`careful-salmon-552`)
unless there is a written reason:

```bash
npx convex export --deployment careful-salmon-552 --path /tmp/before   # the way back
npx convex import --deployment careful-salmon-552 --replace -y snapshot.zip
```

Never `import` into `moonlit-blackbird-812` as a drill. The full runbook (free-plan
limits, the deploy key and GPG secrets the owner must set, RPO/RTO, the row-count
comparison and the 2026-12-06 rehearsal) is in [`docs/backups.md`](backups.md).

## Deploy checklist (before `git push`)

1. `npm run validate` (or `:offline` for speed, full before publish)
2. `npm run typecheck && npm run lint`
3. `npx convex deploy --dry-run` if backend changed
4. Push; watch Vercel deployment + Convex dashboard logs

## GitHub verification gate (#61)

`.github/workflows/verify.yml` runs on pull requests, pushes to main, and manual
dispatch, with no path filters. PR branch pushes use the pull-request run rather
than triggering a second push run. New PR commits cancel superseded runs; main
runs finish even when another merge arrives.

The required `Verify` job runs offline bank validation, TypeScript, lint, all
unit tests, a production build and Chromium browser tests. CI installs both
lockfiles because root Vitest includes native helper tests whose config extends
Expo. setup-node caches dependencies using both lockfiles; checkout does not
persist credentials. Verification uses a nonexistent Convex URL and no secrets.
E2E fixtures seed local data and block backend traffic. Failed runs retain the
HTML report and retry traces for 14 days. The browser suite builds again as its
own stale-build safeguard.

Offline validation checks grounding against cached Wikipedia leads when present
and skips uncached titles. A cached lead missing the answer produces a warning,
since checking the full article needs the network. Schema and answer integrity
checks still run without a cache.

`.github/workflows/sources.yml` runs every Monday at 06:17 UTC and supports manual
dispatch. Its live source validation job starts without a source cache. Wikipedia
rate limits and URL outages should alert maintainers, not block an unrelated PR.
Content authors must still run live validation before publishing. A separate
informational audit job checks production dependencies in both the root and
apps/mobile packages. Findings appear in the logs; audit steps continue on error.
Neither the audit nor source-validation job belongs in branch protection, so a
new advisory without a fix cannot block all merges.

The drift job runs only on pushes to main, never on pull requests or manual
verification runs. It runs `npx tsx scripts/publish.mts --check --prod` against
**moonlit-blackbird-812**. Check mode issues only the public, answer-free
`questions:publishedDigest` query through `/api/query`. It compares each
published id with a SHA-256 of its text, options, category, difficulty,
explanation, source, tags and addedAt, and exits before any Convex CLI call. The
answer is deliberately left out of the digest so it cannot be brute-forced from
the options, which means answer-only drift is invisible to this job; check it
with an authenticated admin `questions:publishedList` run when it matters. Missing, extra or changed ids produce a GitHub warning;
unreachable, malformed or duplicate data fails this separate monitoring job
rather than claiming a match. The drift job is not a required merge check. A
warning is not a request to automatically publish the bank.

No key is needed because the digest query is public and carries no answers.
Convex deploy keys grant write/deploy access and must not be added to
verification CI; never compensate for a narrower query with a prod admin key.
The drift job races the Vercel/Convex production deploy on the same push, so the
first run after a change to the digest query can fail with "Published query
failed" before the new function is live. Re-run it once the deploy is Ready.
For a different explicit read target, use `--check` with `CONVEX_CHECK_URL`.
Ordinary publishing remains unchanged.

After the first successful `Verify` run, the coordinator can enable protection
on main. This PR does not change settings. The following command requires an
up-to-date passing GitHub Actions `Verify` check and a PR, with zero required
approvals because the sole collaborator cannot approve their own PR. Admins
retain an emergency bypass. Force pushes and branch deletion are disabled for
users subject to these rules:

```bash
gh api --method PUT repos/miguelcorderocollar/endless-ai-quiz/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "checks": [{ "context": "Verify", "app_id": 15368 }]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": {
    "dismiss_stale_reviews": true,
    "require_code_owner_reviews": false,
    "required_approving_review_count": 0
  },
  "restrictions": null,
  "required_conversation_resolution": true,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
gh api repos/miguelcorderocollar/endless-ai-quiz/branches/main/protection
```

Review existing protection first, since PUT replaces the configuration. Until the
coordinator applies it, a direct push still deploys without waiting for Actions.
The push workflow itself cannot delay Vercel; normal releases should use PRs and
reserve the admin bypass for emergencies. Optional isolated Convex previews
remain the separate Vercel setup described above and are not part of verification CI.
