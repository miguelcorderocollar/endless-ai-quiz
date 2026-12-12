# Architecture: decision record

Status: **decided** on 2026-11-10. This supersedes the options in #47 and the
open checklist in #34. The issues that implement it link back here.

This file holds the *why*. Issues hold the *what*. If the two disagree, fix the
issue or reopen the decision here. Do not let an issue quietly change it.

## Goals

These come from the owner and drive every decision below.

1. **Free to run.** There is no revenue, and there may never be. The whole
   system has to fit Convex's free tier and Vercel Hobby, with headroom for a
   viral spike.
2. **Simple.** One way to play and as few moving parts as possible. Remove
   things rather than add them.
3. **Professional.** Fast, instant feedback, works offline, no broken states.
   It goes on a CV and gets promoted on social media, so it has to hold up.
4. **The web is the entry point, the app is the product.** Most people only
   click a link: from a friend, the CV or a social post. They should get a good
   game straight away, with no download and no login. People who want to keep
   their progress and compete install the app.
5. **Built to spread.** A leaderboard to argue over ("I know the most about
   AI"). Later, friend groups: get invited, see your position in each group,
   be #1 in two groups and #5 in a third.

## The shape in one paragraph

Questions are a static file. Every client draws, grades and calculates Elo on
the device, so feedback is instant and offline play is the same code path as
online play. **The web is guest-only**: it plays, keeps progress in the
browser, and shows where you *would* rank. **The Expo app is the ranked
product**: Google sign-in, answers synced in batches, server-side Elo,
leaderboard and groups. Convex is only called by signed-in app players.
Everything public (bank, question ratings, leaderboard) is served as cached
snapshots from the Vercel edge, so a spike of guests costs Convex nothing.

```mermaid
flowchart LR
  subgraph Clients
    W["Web / PWA<br/>guest only"]
    A["Expo app<br/>Android now, iOS later"]
  end
  subgraph Edge["Vercel edge (cached)"]
    B["bank.json"]
    R["question ratings"]
    L["leaderboard snapshot<br/>top 100 + histogram"]
  end
  subgraph Convex["Convex (free tier)"]
    AU["auth: Google (Apple on iOS)"]
    SB["answers:submitBatch<br/>re-grade, Elo, rollups"]
    T["userStats · userProgress · answers<br/>questionStats · rank aggregate · groups"]
  end
  W --> B & R & L
  A --> B & R & L
  A -- "signed in only" --> AU & SB
  T -. "one read per refresh,<br/>not one per visitor" .-> L
  T -. daily .-> R
```

## Decisions

| # | Decision | What we give up |
|---|---|---|
| 1 | Keep **Convex**, on the free tier | Nothing yet. Leaving later means an export script, and the backend is open source |
| 2 | **Static bank**; draw, grade and Elo **on the device** | Hiding answers from players, which was never possible once offline play shipped |
| 3 | **Web is guest-only**: no login, nothing uploaded | A web player's progress stays in that browser |
| 4 | **The Expo app is the ranked product** (Android first, iOS later) | Two UIs, but the web one is deliberately small |
| 5 | **Google sign-in only** in the app (plus Apple when iOS ships) | Email and password, along with its reset problem |
| 6 | **Store answers, never scan them during play.** Batched submits, rollups | Unlimited raw history if storage gets tight |
| 7 | **Questions earn ratings from play** | Authored difficulty becomes only the starting value |
| 8 | **Leaderboard**: opt-in, signed-in, minimum answers, exact rank | Proof against a determined cheater (the inspiration app accepts this too) |
| 9 | **Friend groups**: designed now, built after the leaderboard | Nothing |

### 1. Keep Convex

Convex already gives us auth, a transactional Elo update, the replayable
outbox contract, rate limits and the deletion cascade, all tested. The
alternatives each mean rewriting about 2k lines of backend for zero measured
pressure:

- Supabase/Postgres would gain SQL for analytics, but means migrating auth and
  losing reactivity.
- Cloudflare Workers + D1 is cheapest at scale, but we would rebuild auth,
  rate limits and replay ourselves.

Free tier (convex.dev/pricing, checked 2026-11-10): 1M function calls,
0.5 GB storage, 1 GB database I/O and 1 GB egress a month. Past that, Pro is
$25/developer/month with 25M calls and 50 GB. Per-transaction limits: 16 MiB
read, 32k documents scanned, 4,096 index ranges, 1 s of execution.

### 2. Static bank, played on the device

Before this decision, questions reached a player in four ways: the Convex
draw, the answer-free `drawForPlay`, the `reveal` mutation, and the static
`bank.json` (precached by the web, committed into the app). The answers were
already public in `bank.json` and in the APK, so the server `reveal` added in
#58 protected nothing. It also cost a round trip on every answer, which is the
"Checking answer…" pause in #91.

Now:

- Git (`content/questions/*.json`) stays the source of truth. The build emits
  `bank.json`, served from the edge and versioned by content hash. The app
  ships a copy and fetches a newer one when online. Rows store
  `answerKey = sha256(id + "\0" + answer)` and a base64 explanation instead of the
  plain values, and drop `answerAliases` (#105); see section 8 for why that is friction, not security.
- The Convex `questions` table stays, but only so the server can re-grade
  submitted answers, and for admin and publishing.
- Clients draw with the shared `weightedSample`, grade locally and show the
  verdict at once. Options are shuffled per presentation (#54).
- Removed: `reveal`, `draw`, `drawForPlay`, the public `list`, the reactive
  `counts`, and the per-answer redraw.
- If a question is corrected after a client cached it, the server's verdict
  wins on submit and the client reconciles, as it already does for rating.

Size is not a concern. The whole bank is 1,035 questions, 1.06 MB raw and
235 KB gzipped. At 2,100 questions (#22) it is about 480 KB. Shard by category
if it ever passes a few MB. The inspiration app ships about 16k questions per
language inside the APK.

### 3. The web is guest-only

The web is where people arrive, so it has to be good, but it is not where
ranking happens.

- Full play, local progress, local Elo, a local profile and stats.
- **"You'd be #212."** The local Elo is placed against the cached leaderboard
  snapshot. The player is not on the board, so editing localStorage only fools
  themselves.
- The leaderboard and group pages can be viewed. Ranking or joining a group
  says "get the app".
- **No sign-in, no Convex calls.** This removes the guest-claim path (#44),
  the multi-tab sign-out edge cases (#89) and web account management. The
  privacy page stays and says what the web keeps (only the browser's own
  storage).

Encrypting localStorage would not help. The key ships in the page, so anyone
can decrypt, edit and re-encrypt. It does not matter here, because nothing on
the web is uploaded or ranked.

Rule: **no web code path may write ranked state.** If that ever changes, this
decision is reopened first.

### 4. The Expo app is the ranked product

The app is where real players stay, so it should feel native: real native
components, haptics, and the OS sign-in sheet. Expo already exists
(`apps/mobile`, #45), builds for iOS later from the same code (#19), and
supports native Google sign-in. Capacitor (wrapping the web) was considered
when the web was going to be the main product, and rejected once the app
became the product.

- Shared logic (Elo, grading, the draw, the outbox, the bank format) lives in
  one place and both apps import it. Screens are per surface.
- The web is intentionally a smaller surface, so "parity" means the shared
  core behaves the same, not that both UIs have every feature.
- The bank inside the app is encoded at rest, so answers are not readable at a
  glance. This only adds friction, as section 8 explains.
- Costs: a Google Play developer account is a one-time $25. iOS needs the
  Apple Developer Program at $99 a year. It waits until the numbers justify it.

### 5. Google sign-in only

One tap, no passwords, no reset or verification emails to build, and one
account per Google identity, which raises the cost of fake accounts. Apple
sign-in becomes mandatory once iOS offers Google (App Store guideline 4.8).

Decided by the spike (#112), in full in [`auth-google.md`](auth-google.md): the
app takes a Google ID token from the OS through
`@react-native-google-signin/google-signin` and calls
`signIn("google-id-token", { idToken })`. A custom `ConvexCredentials`
provider in `convex/auth.ts` verifies the token's signature against Google's
keys, plus its issuer, audience, expiry and verified email, and signs in the
account keyed by Google's `sub`. It never links accounts by email. It grants
admin only for an email Google is authoritative for: `@gmail.com`, or a
Workspace `hd` domain. Convex Auth has no native-token flow of its
own: v1's providers redirect, and v2's Google method does too (convex-auth
#927 is the open request). The browser redirect with an `endlessai://` deep
link stays as the fallback. It is off until `GOOGLE_ID_TOKEN_AUDIENCES` is set
on the deployment. Google Cloud setup (a web client, Android clients for the
EAS, Play and debug SHA-1s, and an iOS client later) is the owner checklist in
that doc. The custom provider keeps us on Convex Auth 0.0.x until v2 accepts
native tokens.

Existing email/password accounts: hide password signup, keep the provider long
enough to link or migrate the few existing accounts, then remove it.

### 6. Per-user data: store answers, read rollups

Should the full list of answers per user live in the database? **Yes, as an
append-only log that nothing reads during play.** It is what lets the server
dedupe replays, audit a suspicious rating, calibrate question ratings and
recompute everything if the Elo formula changes.

What gets read:

| Table | Shape | Read by |
|---|---|---|
| `userStats` | 1 small doc: rating, counts, streak, per-category | profile, leaderboard index, rank aggregate |
| `userProgress` | done question ids, downsampled rating series, recent answers | a new device (once), profile |
| `answers` | append-only, tiny rows, written in batches | dedupe, audits, recalculation, never on the hot path |
| `questionStats` | per question: attempts, correct, rating | the daily ratings snapshot |

Rules:

- Answers go up as one `submitBatch` per roughly 10 answers (or when the app
  goes to the background), not one mutation each. The server re-grades every
  pick and computes Elo sequentially in one transaction.
- No reactive query over a user's history. No `paginate()` loops in a function
  (this was the root of #64 and #65).
- Keep documents small and rewrite them rarely. Database I/O, not calls, is
  the meter we hit first on the free tier.
- Retention trigger: if storage passes 60% of the tier, prune raw answers to
  the last 200 per user. Rollups keep everything the UI shows.

### 7. Questions earn ratings from play

The inspiration app gives every question its own Elo (665–2600, average about
1620) and updates it from answers. Ours are hand-set: published difficulty is
d1 242 · d2 485 · d3 268 · d4 39 · d5 1. That is why the ladder has no top
(#66): a perfect player stalls around 1500–1650.

`submitBatch` updates `questionStats` alongside the player. A daily snapshot
publishes the ratings next to the bank, and the draw and the local Elo use
them. Authored difficulty becomes the prior for new questions. This absorbs
#33 and #66.

Ratings are stored unrounded (#66). `scoreAnswer` no longer rounds, so a win
worth less than half a point still counts; `userStats.rating`,
`answerEvents.ratingBefore/After` and local progress hold fractional numbers
(the fields were already `v.number()`, and existing integer rows stay valid, so
there is no migration). Round only to show a rating, with `displayRating` in
`src/lib/quiz/elo.ts`; `tierFor` judges the displayed value. `npm run simulate`
plays simulated players through the real draw and Elo to show where each skill
level settles.

**Question ratings (#33).** `questionStats` holds one doc per answered question:
`attempts`, `correct` and `rating`, keyed by the public question id. It is
aggregates only, never a player. A question starts at its authored difficulty
(`authoredQuestionRating`: d1 to d5 is 900, 1150, 1400, 1650, 1900) and every
recorded answer moves it by the inverse Elo update, `scoreQuestion` in
`src/lib/quiz/elo.ts`: the question "wins" when the player misses, so one
everyone gets right drifts down and one everyone misses drifts up. K is
`QUESTION_K` = 12 (the player's settled K is 24), ramped by
`(attempts + 1) / 30` until a question has 30 attempts, so the prior holds
against the first few answers and no answer ever moves it by more than 12.
`submitBatch` (`convex/lib/questionStats.ts`) applies a batch in the same
transaction, once per touched question: one read and one write each, however
many answers the batch holds for it. Scoring and the draw still use the authored
difficulty (`difficultyRating`); consuming this rating is the next step.

*Only placed players move a question.* A newcomer's rating is a placement guess
(start 1000, K up to 224), so a 1500-level newcomer would push an easy question
down about ten times faster than a placed player. An answer moves
`questionStats` only when the player's server-scored count before it is at least
`HISTOGRAM_MIN_ANSWERS` (20, `convex/lib/rollups.ts`), the same bar as the
rating histogram. The first 20 answers of an account (and of a reset account)
still score the player, just not the question.

*Hot docs.* Writes to one question's doc serialise (OCC), which is fine at
today's traffic. Sharding does not carry over: an Elo rating is not a sum, so
shards would drift into separate ratings. If `submitBatch` goes above about 5
per second, or OCC warnings show up, write each placed outcome to a small queue
table instead and have a cron fold the queue into `questionStats` per question,
in order. That keeps shared hot docs off the answer path.

**Placement (#66, #120).** A new player's rating is a guess, so the first
answers should move it a lot and later ones should not. `kFactor(answered)` in
`src/lib/quiz/elo.ts` is the one function that owns it:

    K(n) = 24 + 200 / (1 + n / 10)        n = answers already given

That is 224 for the first answer, 124 at the tenth, 74 at the thirtieth, 42 at
the hundredth and 28 at the five-hundredth, settling to 24. #66 shipped 40 for
30 answers then 24; this replaces its step. `scoreAnswer`, and so `applyAnswer`,
Convex's `answers.answer` and the landing sample, all reach it; nothing else
restates a K.

*Which count.* The server counts `userStats.serverAnswered`, the answers it has
scored itself. A client counts `SavedProgress.answered`, everything the device
played. They agree for an account that only plays here. They diverge in two
places, both safe because the server's rating wins on every reconcile
(`lastRating` after a drain, `syncOnSignIn`). A drain reconciles only when it
leaves nothing sendable queued for this account and the session did not change
meanwhile (`canReconcile`, #217); otherwise the local numbers stand until the
drain that empties the queue:

- A guest who signs in is seeded with their totals but not their rating
  (`claimProgress` never imports a client rating): the account is 1000 with
  `serverAnswered: 0`, so the server places them again with K=224. The app
  takes the server's 1000 at sign-in, so its optimistic number starts from the
  same place. The app also stores the server's count
  (`SavedProgress.serverAnswered`, 0 for a seeded account) and scores
  optimistic answers with it while signed in (`scoringCount` in
  `src/lib/quiz/progress.ts`), so its steps match the server's and the
  displayed rating does not snap after a drain (#215). An existing account is
  the same: `syncOnSignIn` stores the server's count beside `answered`. Every drain then resets the count together with the rating: `answers:submitBatch` returns `serverAnswered` (omitted only when a batch records nothing for an account that predates the rollup, and then the count the device has stands), so a dropped or evicted event, or a drain that raced the sign-in read, cannot leave it drifting. The
  device's `answered` keeps counting everything played, for the profile; a
  guest, an old save and a signed-out device have no `serverAnswered` and use
  `answered`. We chose to re-place instead of trusting the device history: the
  device number is untrusted, and a fast re-placement is cheap.
- A user with events but no rollup (they predate `userStats`) is counted from
  their folded events on their next answer, not from zero; the same fold seeds
  the rollup, so it is paid once.

*Research.* The question was whether to build an uncertainty model or to tune
the K we have. A rating's uncertainty after `n` games shrinks roughly as
`1/sqrt(n)` (its variance as `1/n`), which is what Glickman's Glicko makes
explicit with a rating deviation `RD` that starts at 350 and falls with every
game, and shrinks the update step with it
(<http://www.glicko.net/glicko/glicko.pdf>; Glicko-2 adds a volatility term,
<http://www.glicko.net/glicko/glicko2.pdf>). TrueSkill does the same with a
Gaussian sigma per player (Herbrich, Minka and Graepel, NIPS 2006). Chess
federations approximate it with a K that depends on games played (FIDE: 40
for a player's first 30 games). Computerized adaptive tests do it by
selecting items near the current ability estimate and shrinking the step with
each answer (van der Linden and Glas, *Computerized Adaptive Testing*, 2000).

We did not build Glicko. It needs a stored `RD` (and a clock to inflate it), a
schema change on `userStats` and a second number on the web, in the app and on
the landing sample, to buy what the answer count already carries: this game has
no rating period and no long absences, so `n` is a fair stand-in for `RD`. The
hyperbolic schedule has the same shape as Glicko's step (large, then roughly
`1/n`), needs no stored field and no migration, and old progress loads as it
is, because `answered` and `serverAnswered` already exist.

*Constants, measured.* The acceptance bar is: a perfect player reaches 1600
within 30 answers, and a random guesser does not pass 1100. `npm run simulate`
(200 players, the real bank) gave, after 30 answers:

| player | flat 24 | #66 step 40/24 | placement |
|---|---|---|---|
| random guesser | 869 | 819 | 724 (max 988) |
| 70% accurate | 1108 | 1150 | 1230 |
| 85% accurate | 1189 | 1264 | 1435 |
| perfect | 1276 | 1391 | 1692 (min 1604) |
| true skill 1400 | 1197 | 1267 | 1387 |
| true skill 1800 | 1266 | 1371 | 1622 |

A grid over `K0 = 24 + A` and half-life `h` (A 120-260, h 4-12) showed the
trade: a larger A or h places a strong player faster but widens the error of
a middle player at 30 answers (RMSE vs true skill 1200 about 70 at A=160, h=6,
about 94 at A=200, h=12). A=200, h=10 clears the 1600 bar for about 99.5% of
simulated perfect players (mean about 1690; on 1000 players per seed range, 0-7
ended below 1600, lowest 1569) and keeps about 99.9% of guessers at or under
1100 (0-2 of 1000 above it, highest 1179). The 200 seeds in the table above
happen to clear both bars outright. Its long-run
spread is the same as before (about 50 RMSE at 300 answers). A linear taper
needed a higher start for the same result, and #66's step left a perfect
player at 1391.

*The draw is unchanged.* #120's scope also asked for a draw that spreads
difficulty during placement. We tried a wider match (sigma 350) and a stretch
(aim 200-300 above the rating) in the placement window. A perfect player gained
about 55 points after 30 answers at the same K, and a guesser's best rating
rose by about 50, because the bank holds 40 questions above d3 and the extra
spread mostly serves up questions the player cannot yet separate. The
exploration share (15%) and the sigma of 250 already spread the draw, so the
extra rule was dropped rather than shipped for a gain a K change gives for free.
Revisit it when the bank has more hard questions.

### 8. Leaderboard and integrity

Be honest about what can be protected. Answers have to be on the device for
offline play, so a determined player can always pick the right one.

| Threat | Web | App |
|---|---|---|
| Looks up the answer mid-game | Easy (dev tools) | Hard (unpack the app) |
| Edits stored rating | Pointless: never uploaded | Pointless: the server recomputes it |
| Scripts our API directly | Possible | **Equally possible.** The inspiration app's endpoints were plain strings in its APK |

The phone stops casual cheating. The server stops the rest:

- Signed-in Google accounts only, at least 50 server-recorded answers to
  appear, and opt-in visibility (#8).
- Rate limits (already built in #59).
- Plausibility flags: answering faster than anyone could read, or near-perfect
  accuracy on top-rated questions. Flagged players are hidden pending review.
  The admin can ban.
- Optional, only if cheating becomes real: **Play Integrity** attests that
  requests come from our genuine app on a genuine device. The default free
  quota is 10k requests per app per day, so check it once per session, not
  per answer.

Display:

- A public top 100, served as a cached snapshot (refreshed every few minutes,
  one Convex read per refresh).
- Exact rank for any signed-in player through the official
  `@convex-dev/aggregate` component (O(log n), a small extra write per batch).
- A rating histogram doc maintained in `submitBatch` powers percentiles and
  the web's "you'd be #X".

### 9. Friend groups

Designed now so nothing blocks them, built after the global leaderboard.

- `groups` (name, owner, invite code) and `groupMembers` (group, user).
- A group board reads only its members' `userStats`. Groups are small, so this
  is cheap and needs no aggregate.
- The invite link is the viral loop. A friend opens it on the web, previews
  the group board and plays as a guest straight away, then installs the app to
  join.
- Later candidates on the same tables: weekly challenge (#9), async matches
  (#13).

## Free-tier budget (measured 2026-12-12; phase 1 re-measured 2026-12-12)

Measured on the dev deployment with `scripts/loadtest.mts` (#103, procedure and
limits in [`load-test.md`](load-test.md)): 12 to 20 throwaway accounts played
the app's own calls, and every execution's calls and database I/O were read from
the Convex function log (`usageStats`), the accounting the dashboard bills from.
The first run (the baseline, run 3) ran the code of #237 (the profile reads the
rollups) on top of the batched outbox (#233), as of `4b7fcd7`. The tables below
are **phase 1 of the I/O plan (#239)**, re-measured on 2026-12-12 with the same
command as the baseline (`--players 12 --sessions 10 --concurrency 1`) on dev
code at `wp2/239-phase1-io` (deployed 19:33 UTC): batches of 25, one
`userProgress` write per batch, grading from `questionKeys`, and the launch
skipping `progress:doneIds` once the count it matches is known. Phase 1 also
includes #245 (16 histogram shards), which the baseline predates and which makes
`stats:distribution` read 18 documents instead of 3 (+4.4 KB a profile open).
Guests make **zero** Convex calls, so only signed-in app sessions count.

Limits (the free plan, convex.dev/pricing, checked 2026-12-12): 1,000,000
function calls, 1 GB database I/O, 0.5 GB database storage a month. A hard cap on
the free plan; Starter bills overage ($2.20 per extra 1M calls, $0.22 per extra
GB of I/O or storage).

**One app session** is a launch sync (`ensureProfile`, `me`, `claimProgress`,
`myStats`, and `progress:doneIds` only while the account's count has moved or was
never read), 20 answers sent as one `submitBatch` call (the outbox flushes at 25,
`SUBMIT_BATCH_MAX`) and one profile open (`me`, `myStats`, `progress:profile`,
`stats:distribution`). The cost still grows with the player's history, because
`submitBatch` reads and rewrites the whole `userProgress` document once.

| Per player | Calls | Database I/O, phase 1 | Before (run 3) | Storage |
|---|---:|---:|---:|---:|
| Sign-up, once | 3 | 2.6 KB | 2.6 KB | 2.5 KB (rows) |
| Session 1 (answers 1–20) | 10.3 | 38 KB | 57 KB | 13.4 KB (answers) |
| Session 5 (answers 81–100) | 9.3 | 76 KB | 137 KB | 13.4 KB |
| Session 10 (answers 181–200) | 9.3 | 91 KB | 175 KB | 13.4 KB |
| A 10-session month, in all | 99 | 0.75 MB | 1.3 MB | 153 KB |

A stored answer is 669 B (362 B document, about 307 B of index entries by
estimate). `userProgress` is 17 KB at 200 answers and is part of the account's
storage; it stops growing at the 2,100-id cap.

| Month (10 sessions per account) | Calls (1M a month) | I/O (1 GB a month), phase 1 | I/O before | Storage added (0.5 GB in all) |
|---|---:|---:|---:|---:|
| Normal: 100 app sessions a day, 300 accounts | 30k, **3.0%** | 230 MB, **23%** | 406 MB, 41% | 46 MB, **9%** |
| Viral: 1,000 app sessions a day, 3,000 accounts | 297k, **30%** | 2,297 MB, **230%** | 4,058 MB, 406% | 460 MB, **92%** |

Calls and I/O reset every month; **storage does not, it accumulates**. The
storage column is what one month adds, so the viral month leaves the tier 92%
full and a second one would reach about 184% (no pruning); the normal scenario
adds 9% a month and fills it in about 11 months. Units: limits are taken as
decimal (1 GB = 10^9 B) and `KB` above is 1,024 B; the pricing page does not
say which GB it means, and if it is 2^30 B the I/O and storage percentages are
up to 7% too high.

**Capacity at free-tier limits**, at 10 sessions per account: about 101,000
sessions **a month** on calls and **13,000 a month on database I/O (about 435 a
day)**, up from 7,400 (250 a day) before phase 1; storage holds about 32,600
sessions **in all**, not a month. Database I/O is still the first monthly meter
to fill, as decision 6 predicted, but phase 1 took it from six times the
estimate this table replaced (20 KB a session, 5 calls) to under four. `submitBatch`
is still 77% of a session's I/O at session 10 (84% before), because every batch
reads and rewrites the 17 KB rollup, once now. Where phase 1 saved the 84 KB of
session 10: the one batch (−77 KB: one rollup round trip instead of two, and
grading reads 170-byte keys, not 920-byte questions), the launch skipping the
done list (−12 KB), against the 16 histogram shards the profile now reads
(+4 KB). Measured 91 KB is above the 85 KB the proposal modelled, almost all of
it that shard read. A batch of 20 instead of 10 measured 16–31% less I/O on the
first four sessions before phase 1. An installed APK gets only the server half
(it still flushes at 10 and reads the done list at every launch). The aggregated
output for these claims is in [`evidence/103/`](evidence/103/README.md) (the
baseline) and [`evidence/239/`](evidence/239/README.md) (phase 1).

Two meters still project above the 60% trigger in the viral month (I/O at 230%
after phase 1, 406% before), so each keeps its follow-up: database I/O (#239) and
storage (#240), where the 200-answer prune does not help in the first month, and
storage accumulates. The third finding, concurrent batches colliding on the
single `ratingHistogram` document, was fixed by #241 (16 shards).

Not covered: reactive re-runs while a screen stays open, token refresh, the
leaderboard and groups. Pending the owner: dashboard screenshots to confirm the
script's totals (calls, database bandwidth, storage) for a run of
`--players 20 --sessions 5`, see `load-test.md`. Until then the written side of
I/O (index rows) and the index share of storage are estimates.

## Research notes

### The inspiration app

Endless Quiz (`com.timleg.quiz`, v1.0.3.5.0). Inspected for structure only,
on 2026-11-10. Nothing was decrypted or copied.

- A native Kotlin Android app. The bank is a set of bundled SQLite files, one
  per language, 1–7 MB each. English has about 16k questions, and every
  question field is encrypted at rest.
- Grading and Elo run on the device. A local `Log` table records old and new
  player rating, the question's rating change, the K-factor (20) and a
  `sentToServer` flag, which is an outbox like ours.
- Questions carry their own `rating` and `percent` correct, updated from play
  (`rating_update.php`) and refreshed down (`fetch_fresh_ratings.php`).
- The server is a few PHP endpoints: account creation, incremental question
  updates, rating stats (percentile), high scores, weekly challenge, friends
  and multiplayer. Identity is Google Play Games. Ads fund it.
- Weekly-challenge questions are pre-assigned in the bank (a
  `weeklyChallengeDate` column).
- The web version (`endquiz.com/quiz.php`) has no login. It fetches batches
  that include the correct answer, grades in the browser, keeps Elo in a
  cookie (starting at 800) and shuffles options on the device. It is a teaser
  for the app.

Takeaways we adopted: ship the bank to the device, grade locally, rate
questions from play, and accept casual integrity on the leaderboard. Where we
differ: server-side Elo for ranked players, and server-side checks instead of
trusting the uploaded rating.

### This codebase before the decision (2026-11-10)

- Four question delivery paths, as described in section 2.
- `myCompleted` and `stats.history` scanned a user's whole event history
  inside reactive queries that re-ran after every answer (#64), using
  `paginate()` loops (#65).
- Web sign-in never ran `claimProgress` or `ensureProfile`, because
  `Account` was no longer rendered (#44). The app did run them.
- Two full UIs kept in step by hand (`docs/native-parity.md`, #50, #51).

### Rejected alternatives

- **Full web accounts and a ranked web.** It means more code (claim, sync,
  multi-tab, deletion on two surfaces), and the cheating surface is larger
  where casual cheating is easiest.
- **Capacitor wrap instead of Expo.** One codebase, but a website-in-a-frame
  feel and Google blocking embedded-webview sign-in. It made sense only while
  the web was the main product.
- **Local-first everywhere with no server Elo.** No leaderboard you can trust,
  and merging divergent Elo chains needs the events anyway.
- **Postgres or dual writes for the event log.** Two datastores for no
  measured pressure, and dual writes fork a sequential Elo chain.
- **Server-graded reveal (#58) as the trust model.** It cannot hold once the
  bank is offline, and it breaks instant feedback.
- **Encrypting local state as anti-cheat.** The key ships with the client, so
  it only adds friction.

## Invariants

Code review should enforce these.

1. **Guests make zero Convex calls.** Public data comes from edge snapshots.
2. **No web code path writes ranked state.**
3. **Nothing scans `answers` during play or on profile views.** Per-user reads
   come from rollups.
4. **The server re-grades every submitted pick.** A client's rating or verdict
   is never trusted.
5. **Feedback is local and instant.** No network round trip between a tap and
   the verdict.
6. **One shared core for game logic.** A rule (Elo, draw, grading, outbox)
   exists once and both apps import it.

## Roadmap

The [Endless AI Roadmap](https://github.com/users/miguelcorderocollar/projects/8)
project tracks the implementation. Each work package is an `epic` issue with
sub-issues that carry their own acceptance criteria and validation steps. See
`AGENTS.md` → *Working the roadmap*.

**Web first (2026-12-06).** The goal is a stable, polished product that can be
shown to people, so quality comes before feature count. The web is public and is
where most people meet the product; the Android APK stays private for now. The
play loop and the design are settled on the web, then ported to the app, and
only then does ranked play and sign-in land on the app. The decisions above are
unchanged; only the order is.

| Phase | Work package | Issue |
|---|---|---|
| A · Web product | WP0 · Safety net and operations (CI gate, error monitoring, backups, domain) | #94 |
| A · Web product | WP1 · The web play loop on the shared core | #95 |
| A · Web product | WP4 · The web becomes guest-only | #98 |
| A · Web product | WP9 · Showcase-ready web: design, accessibility and polish | #156 |
| B · App and ranked | WP10 · The app catches up with the web | #157 |
| B · App and ranked | WP2 · Answer sync v2: batched submits, rollups, no history scans | #96 |
| B · App and ranked | WP3 · Google sign-in for the app | #97 |
| B · App and ranked | WP5 · Questions earn ratings from play | #99 |
| B · App and ranked | WP6 · Leaderboard v1 (the web page needs ranked data from the app) | #8 |
| B · App and ranked | WP7 · Ship the Android app | #18 |
| C · Growth | WP8 · Friend groups | #100 |
| C · Growth | Product analytics (PostHog), content growth and tooling | #40, #22 |

Phase A ends with a showcase QA pass of the web (#159). Phase B starts by
porting the settled design and loop to the app (#158) before sign-in.

Closed as superseded by this decision: #34, #44, #47, #50, #51, #56, #89.

## Revisit when

- Convex usage passes 60% of any free-tier meter: batch harder, prune, or move
  to Pro. Measured on 2026-12-12, the viral month passes it for database I/O
  and storage (#239, #240).
- Cheating shows up on the leaderboard: turn on Play Integrity and tighten the
  flags.
- Few web players install the app: reconsider letting the web sign in,
  unranked.
- The bank passes a few MB: shard `bank.json` by category.
- The Android numbers justify it: iOS through Expo, with Apple sign-in (#19).
