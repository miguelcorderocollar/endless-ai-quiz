# Parity with the web app — what the native build still lacks

The goal is that the Android app is the same product as the web app, not a
smaller cousin. This is the honest gap list, split by whether a difference is
deliberate or just unfinished.

Updated after the parity pass that closed items 1 through 9 below, and again
when the shared game core landed (#104).

## The rule

**The shared core is identical; the UIs differ on purpose.**

Every rule of the game lives once, in `src/lib/quiz/core.ts`, and both apps and
Convex import it (architecture invariant 6):

| Rule | Core function | Called by |
| --- | --- | --- |
| Which question next (no repeats, category filter, Elo-matched) | `nextQuestion`, `firstQuestion` | web `PlayQuiz.tsx` and the session reducer, native `lib/playRun.ts` and `lib/usePlaySession.ts` |
| The play session: pick, reveal, Next or exhausted, resume (#178) | `sessionReducer`, `restore`, `progressAfter`, `filterKey`, `type Phase` (`session.ts`) | web `src/lib/web/usePlaySession.ts`; native `lib/usePlaySession.ts` runs `sessionReducer` and `pickedCorrect`, `lib/recordAnswer.ts` runs `progressAfter`, and `app/index.tsx` keys the run by `filterKey`, over the bundled bank (#106, #185; `restore` is not used, a native run does not resume across screens) |
| A page of questions | `playableBank`, `firstQuestion`, `nextQuestion` (`drawPage` and `drawPageOf` remain the server's `questions:draw`) | the app's only draw: the bundled bank, no Convex call |
| Is the pick right | `grade` | both screens, Convex `answers:reveal` and `answers:submitBatch` (`answers:answer` stays for installed clients that predate it) |
| Option order per presentation (#54) | `presentOptions(question, seed)`, `presentationSeed` | both screens. Web keeps the seed per session (`seedFor`, sessionStorage) so a reload keeps the order and keys 1-4/A-D follow it; native draws a seed each time a question is shown and keeps none, so a cold restart mid-question shows a new order (intended, not a parity gap) |
| The progress update after an answer (Elo, counters, done list, recent) | `applyAnswer` | both screens |
| The progress model: `SavedProgress`, `EMPTY_PROGRESS`, `RECENT_CAP`, `sanitizeProgress` (`progress.ts`) | — | web store `src/lib/progress.ts`, native store `apps/mobile/src/lib/progress.ts` |
| Which stored category keys still exist | `sanitizeFilter` (`filter.ts`) | web `src/lib/web/filter.ts` |

The core is pure: no React, React Native, Next or `convex/_generated` (an ESLint
`no-restricted-imports` rule on `src/lib/quiz/**`), no browser global (`window`,
`document`, `localStorage`, `sessionStorage`, `navigator`, a
`no-restricted-globals` rule on the same files), both proven by
`src/lib/quiz/lintBoundary.test.ts`, and it never reads the clock or
`Math.random`. Callers inject `random`, `seed` and `now`, which is what lets a
phone, a browser and a Convex query run the same call. The Elo formula itself
stays in `elo.ts`.

What is *not* shared, on purpose: storage (localStorage vs AsyncStorage, which
is why `apps/mobile/src/lib/localBank.ts` only holds the bundled bank and no
longer draws from it; the web's stores and caches live in `src/lib/web/`, behind
the one localStorage helper `src/lib/web/storage.ts`), views, and the platform affordances listed next. A new
rule goes in the core and is imported; if you find yourself writing a draw,
grade or progress update inside `apps/mobile` or a component, it belongs in
`src/lib/quiz`.

## Deliberately different, and should stay that way

| Web | Native | Why |
| --- | --- | --- |
| Keyboard play: `1-4`/`A-D` to answer, arrows to move, `Enter` to advance, `?` for Learn (#26) | Tap only | A phone has no keyboard. Worth a volume-key shortcut someday; not parity work. |
| `InstallBanner` (#17) | — | The app *is* installed. The PWA prompt is meaningless here. |
| `UpdatePrompt` (#17) | — | Native updates come through the store or EAS Update, not a service-worker diff. |
| `manifest.shortcuts` long-press | Android app shortcuts | Not implemented; a later nicety. |
| Service worker, network-first shell | — | Same reason. |
| First-visit intro line and the one-time Elo caption (#151), link-preview card and per-route titles | — | They serve a stranger arriving from a shared link, which is a web-only door. A phone user installed the app on purpose. Revisit when the app gets its own onboarding. |
| `/categories` is a route you navigate to | A screen you push and dismiss | Same reason, sort of: the phone has a back gesture and no address bar, so "a page" is a stack entry. The content is identical. |
| Film grain: an `feTurbulence` data URI | A generated 120x120 noise tile | React Native has no canvas to run a filter in, so `npm run assets:grain` regenerates the same noise — three octaves at 0.9 base frequency, sampled on a torus so the tile repeats seamlessly — and overlays it at the same 0.035. |

## Closed, and how

Each of these was a real gap. What follows is what replaced it, because the
"how" is the part worth keeping.

1. **Play the full bank offline.** `assets/bank.json` is the whole published
   bank, generated by `npm run bundle:bank` from `content/questions` and
   validated by the same `questionSchema` as every other read of the bank. It is
   committed rather than regenerated per build, because a Metro bundle is built
   by Gradle and nothing in the Next build can refresh it — so `npm run validate`
   fails when it drifts, which is what stops it going stale quietly.
   The quiz screen plays only from it (#106): `startRun` (`apps/mobile/src/lib/playRun.ts`)
   takes `playableBank` (bank minus the done list, inside the filter) and
   `firstQuestion` from the shared core, like the web's `PlayQuiz`, and `sessionReducer` runs pick, reveal
   and Next, the same functions as the web. There is no Convex draw, so the quiz screen makes no Convex call and a cold
   start offline shows a question at once. The other screens follow (#222):
   `categories.tsx` takes its counts (and a guest's accuracy bars) from the bundled bank through
   `localCategoryRows`, like the web, and every `useQuery` in `apps/mobile/src/app` and `components`
   is skipped while signed out (the profile's population and list included; a guest sees a
   sign-in note on the "all players" tab until #119 caches a snapshot).
   `src/lib/quiz/guestNoConvex.test.ts` scans the source for any `useQuery` without the auth skip
   and any `useMutation`; `app/account.tsx`, the sign-in flow, is the one exemption.
   **The Convex client stays, and a cold start opens no socket.** `ConvexAuthProvider` needs the
   `ConvexReactClient` to sign in at all, so the client is created on every launch. In convex 1.49 its
   constructor only stores options; the WebSocket opens lazily on first access to `sync`
   (`convex/dist/esm/react/client.js`). Signed out, nothing reads `sync`: skipped queries never
   `watchQuery`, `setAuth` runs only with a session, and with no stored token there is no call. So a
   signed-out cold start opens no socket (checked with a stub WebSocket). The one remaining case is a
   socket left open after an in-session sign-out, which sends nothing. Pending device check:
   airplane mode, signed out, categories and profile show no errors.
   Signed in, a pick still goes through the outbox so the server re-grades it.
2. **Queue answers and sync on reconnect.** The replay rules were the substantive
   part, and they are now shared rather than ported. `src/lib/answers/outboxCore.ts`
   owns ordering, the cap, sanitising, stop-at-first-failure, per-account
   attribution, batching and `shouldReconcile`; `apps/mobile/src/lib/outbox.ts` is the
   AsyncStorage adapter (the web's localStorage adapter went with #116). The two differ only in
   the two things that genuinely differ: reads are async (so the queue is a
   write-through mirror seeded once at startup) and there are no cross-tab syncs
   (one process, one module). The root layout holds the splash until the outbox
   has been read, because an answer enqueued into a not-yet-hydrated mirror is an
   answer that vanishes from both memory and disk.
   Answers leave in batches (#110): `runDrain` sends the queue, oldest first, as
   `answers:submitBatch` calls of `SUBMIT_BATCH_MAX` (25, #239: a 20-answer
   session is one call). Per answer, `recorded` and `deduped` are delivered,
   `rejected` is dropped and never retried, and `rate_limited` stays queued, in
   order, with the retry deadline. A failed call parks its whole batch. The app
   flushes when a full batch is queued (`shouldFlushNow`, read in
   `recordAnswer`, skipped while a drain is sending or a deadline is pending),
   when it leaves the foreground, on reconnect and on launch or sign-in
   (`OutboxFlusher`). Fewer than a batch wait for one of those, so the server can
   trail the device by up to 24 answers while the app is open. The web has no
   outbox, so there is no tab-hidden flush. Pending device check: 60 answers in
   airplane mode, then reconnect, show as 3 `submitBatch` calls (25, 25, 10) in the dev log.
3. **Sync status in the masthead.** `apps/mobile/src/components/SyncStatus.tsx`
   was ported from the web's component, which #116 removed along with the web
   outbox (the web is guest-only and sends no answers). `OutboxFlusher` lives in
   the root layout rather than per route, because a phone moves between four screens and
   the queue has to outlive all of them. The `offline` half comes from NetInfo
   in a store shaped exactly like `src/lib/pwa/network.ts`.
4. **Elo graph.** `EloChart` from the web's former `src/components/Stats.tsx` (native: `components/EloChart.tsx`)
   (removed with #116, the web is guest-only), redrawn in
   `react-native-svg` with the web's arithmetic intact: same four gridlines,
   same `CHART_MIN_SPAN` floor, same signal median — all three from the shared
   `src/lib/quiz/histogram.ts`, so neither side can restate them. The drawing is
   1:1 (the viewBox *is* the measured panel) rather than the web's stretch,
   because the web's mild non-uniform scale becomes a visible text distortion on
   a phone-width panel.
5. **Per-category accuracy bars.** These were on the web's `/categories` page,
   not its profile, and `docs/native-parity.md` used to say otherwise. The
   arithmetic moved to `accuracyByCategory` in `src/lib/quiz/categoryAccuracy.ts`
   and both screens call it, so a category you have never answered is `null` on
   both — a dash against an empty bar, not a 0%.
6. **Distribution and percentile.** Same component, same population read
   (`stats:distribution`, the histogram doc, #64), same
   copy. It is only interesting once there is a population; it renders the
   "no rated players yet" branch honestly until then.
7. **Done list as one ordered list.** `DoneList.tsx`, newest first, misses in red
   among the finished rows, capped at fifty and headed "latest answers". The
   ordering, the cap and the newest-wins verdict are `buildDoneList`'s in
   `src/lib/answers/doneList.ts`, shared rather than restated. The bank it
   resolves ids against is the bundled bank (#64: the profile no longer
   subscribes to the server's list), so the list works on a plane, which the
   web's does too. The done ids are the device's own list, replaced once per
   session on sign-in from `progress:doneIds`, except when `myStats` says the
   account's server count is the one the device's list was last known to match
   (`doneSync.ts`, #239), in which case the read is skipped and the list the
   device kept (plus the account's still-queued correct answers) stands. The
   count is stored per account, follows the device's own drains while they
   explain the server's count, and is forgotten on sign-out and on a reset. A
   count that moved means another device played, so the list is read again.
8. **Display name and the two things next to it.** The profile header carries
   the web's three actions: rename, reset, sign out, each behind a `Popup` —
   `Modal` on native, because a dialog that ignores the status bar and the
   gesture bar is clipped by the notch. No handle line on either app: it is the
   account's internal id, and `admin` is the only marker that stays.
9. **Best streak.** In the Elo block's subline, in the web's format:
   `12 answered · streak 3 · best 7`.
10. **Ambience, partially — and the blobs are gone from both apps.** The film
    grain made it across as a generated tile (see the table above). The drifting
    blob backdrop did not, and it is now removed from the web too.

    Three attempts, all visible on a real device: SVG circles with a
    `RadialGradient` filled their bounding boxes flat, so the backdrop was
    hard-edged pale rectangles; a baked sprite with the blobs animated by
    interpolating `left`/`top` stacked them all in the corner, because the native
    driver only animates `transform`; and a correct sprite-and-transform version
    was smooth in measurement — worst adjacent-pixel step 1/255 — but still read
    as concentric rings, because a shallow radial ramp is precisely what 8-bit
    alpha bands into, and dithering the ramp away did not fix it at this size.

    A backdrop that cannot be made to look like nothing is worse than no
    backdrop, so `AmbientBackground` came out of the web's root layout and the
    native app kept only the grain. The grain is noise, so it does not band,
    which is why the two halves got opposite verdicts.

## Still missing, and it is real work

1. **Signed-in population for the percentile.** Not a client gap: the query and
   the chart are both there, and `count === 0` renders honestly. It is waiting on
   people.
2. **Android app shortcuts.** The web has `manifest.shortcuts`; the long-press
   launcher icon here does nothing. A nicety, not a parity hole.
3. **No automated UI coverage for the native screens.** The web has 22 Playwright
   specs and the unit suite covers the native pure logic (progress, outbox,
   bundled bank, shared readers). The screens themselves are checked by a person
   holding a phone, which is the honest state of a React Native app without
   adding a second test environment. Worth fixing with `detox` or Maestro if the
   app keeps growing.
4. **The phone-first scale and reveal layout (#148).** The web reads its type,
   spacing and tap-target sizes from `src/lib/design/tokens.ts`, steps the
   question down by length (`questionStep`), makes long options dense
   (`optionDensity`), pins Next to the bottom of the screen and has an
   "Explanations" setting (`src/lib/quiz/settings.ts`). The app still types its
   own sizes per screen and has none of the rest. The module is pure and
   reachable as `@shared/lib/design/tokens`; the reasoning is in
   `docs/design/phone-scale.md`.

## What is at parity

- The quiz loop: draw, answer, immediate reveal, explanation, Learn link.
- Elo, locally and reconciled to the server when signed in.
- Category filter, with the same copy on both pickers (filtered answers move the
  Elo like any other, #68), and the per-category accuracy and bank-size columns.
- Sign in / sign up / sign out, and the guest-to-account claim.
- The profile: identity header, the Elo block, the you / all-players tabs over the
  chart and the distribution, the browsable done list.
- Offline play and the answer outbox, with the same exact-replay semantics.
- The sync status, in the masthead, with the same labels.
- Typography and palette: the same Instrument Serif, IBM Plex Sans and Mono, and
  the same `ink`/`paper`/`signal` values as `globals.css`.
- The film grain over the dark areas.

## Native-only, and worth keeping

- **Haptics on every answer** (`expo-haptics`). The web cannot do this.
- **Real safe-area handling** via `react-native-safe-area-context`, rather than
  `env(safe-area-inset-*)` CSS.

## The one place this could still drift

Nothing in the Convex calls, since #183: the app imports the generated `api`
(`@convex/_generated/api`) and derives the result types it stores with
`FunctionReturnType`, so a server function or `returns` change is a type error
in `npm --prefix apps/mobile run typecheck`. The README has the details.
