# Phone-first type, spacing and layout (#148)

The owner's complaint, in short: on a phone the main screen is too much. A big
wordmark, a question that can run long, four options, then the answer with its
explanation and Learn link. This is the research behind the fix, what was
measured, and what was decided.

The numbers live in `src/lib/design/tokens.ts` and again as `@theme` variables
in `src/app/globals.css`; `src/lib/design/tokens.test.ts` fails when the two
differ. The layout rules are pinned by `e2e/phone-fit.spec.ts`. The
measurements and screenshots come from `npm run audit:phone`
(`scripts/phone-audit.mts`), and the pairs are in `docs/screenshots/148/`.

## Which phones

Sizes are CSS px, which is what a layout sees. StatCounter's worldwide mobile
figures for mid-2026 put 414x896 first (about 13.6% in August), then 360x800
(9.3%), 390x844 (6.8%) and 393x873 (5.3%). Those four are under 40% of traffic
between them, so the tail is long, but it clusters: nearly everything is 360 to
430 wide. Current iPhones are 393x852 (16), 402x874 (16 Pro, 17 Pro), 430x932
(Plus) and 440x956 (Pro Max). 320x568 is the small floor (iPhone SE first
generation, and any phone with display zoom on).

| Screen | Why it is here |
| --- | --- |
| 320x568 | the floor: small phones and zoomed displays |
| 360x800 | the most common Android size |
| 375x667 | iPhone SE 2 and 3, short and narrow |
| 390x844 | iPhone 12 to 15 |
| 393x873 | Pixel and recent Android |
| 412x915 | large Android |
| 414x896 | StatCounter's largest single share |
| 430x932 | large iPhone |

Two things about those numbers matter more than the list itself.

**A browser tab is shorter than the screen.** StatCounter reports the screen.
A first visit arrives in a tab, where the status bar, the address bar and the
system navigation take roughly 130 px (an estimate: it differs by browser and
changes as the bars collapse). So 360x800 is about 360x670 of page. Every size
was audited twice, whole (the installed app) and minus 130 (a tab).

**Width decides line count, height decides the fold.** A 200 character question
is eight lines at 320 px and six at 390 px in the old size.

Sources:
[StatCounter, mobile screen resolution, worldwide](https://gs.statcounter.com/screen-resolution-stats/mobile/worldwide),
[iPhone viewport sizes](https://screensizechecker.com/devices/iphone-viewport-sizes),
[iOS resolution reference](https://iosref.com/res),
[YesViz viewport sizes](https://yesviz.com/viewport.php).
The StatCounter shares are as reported in December 2026 for August 2026; its
pages carry different month labels, so confirm on the live chart before quoting
them. Sources disagree on whether the iPhone 17 is 393 or 402 wide; both are
inside the range audited.

## Touch targets

- WCAG 2.2 SC 2.5.8 (AA): at least 24x24 CSS px, or spacing that makes up for it.
- WCAG 2.5.5 (AAA): 44x44 CSS px.
- Apple's guidelines: 44x44 pt. Material: 48x48 dp, with 8 dp between targets.

The token is 44 (`SPACE.target`), each way, for everything tappable. Primary
buttons and option rows are 48.

Sources:
[WCAG 2.2, Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum),
[Android accessibility, touch target size](https://support.google.com/accessibility/android/answer/7101858),
[Apple, UI design tips](https://developer.apple.com/design/tips).

## The bank

1294 published questions, 1279 with a source (so a Learn link). Lengths in
characters; the caps are 200, 80 and 500 (`LENGTH_CAPS`).

| | p25 | median | p75 | p90 | p95 | p99 | max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Question | 63 | 82 | 107 | 137 | 154 | 182 | 198 |
| One option | 9 | 15 | 38 | 53 | 59 | 70 | 80 |
| Longest option of the four | 12 | 19 | 46 | 60 | 67 | 75 | 80 |
| All four options together | 35 | 59 | 157 | 208 | 228 | 264 | 300 |
| Explanation | 211 | 256 | 299 | 349 | 400 | 472 | 497 |

The shape is two populations. Half the bank is a short question with four
names or numbers as options. A quarter has sentence-length options, and those
are the screens that overflow: the options, not the question, are the largest
block. The explanation is long almost everywhere (median 256), so the reveal is
the tallest part of nearly every screen.

The audit cases are real questions:

| Case | Id | Question | Options | Explanation |
| --- | --- | --- | --- | --- |
| typical | `hst-0035` | 85 | 14, 10, 14, 17 | 271 |
| worst | `hwr-0025` | 162 | 75, 75, 70, 74 | 472 |
| long question | `pro-0022` | 198 | 7, 11, 10, 8 | 469 |
| long options | `pap-0049` | 155 | 77, 79, 71, 73 | 357 |
| long explanation | `con-0030` | 86 | 53, 51, 55, 56 | 497 |

## What the audit found on main

Five cases, eight screens, whole and as a tab: 40 reveals each way.

| Right after an answer is picked | Installed | In a tab |
| --- | --- | --- |
| Next is on screen | 6 of 40 | 3 of 40 |
| Some of the explanation is on screen | 31 of 40 | 25 of 40 |
| All four options were on screen before the pick | 36 of 40 | 29 of 40 |

- **Next is below the fold almost always.** With any long field it is below at
  every size, 430x932 included. In a tab it is below for the *typical* question
  at 360x800 and 390x844. Moving on, the most repeated action in the game, took
  a scroll on most answers.
- **The worst case is 1172 px of page on an 800 px screen** (360x800), 1274 px
  at 320x568. The question alone is six lines of 28 px serif, 210 px.
- **The masthead is 65 px**, and the loading frame's copy of it 73 px, so the
  page shifted by 8 px when the first question arrived.
- **No control on the quiz screen is a 44 px target.** Gear 17x17, cats 35x17,
  the wordmark 81x31, Learn 60x17, Next 94x39; on the profile, the privacy and
  keep-playing links are 17 px tall.
- **Sizes are ad hoc**: `text-[0.95rem]` in six places, `text-[1.75rem]`, and
  Tailwind steps chosen per component.

## Decisions

### Type

| Token | Size / line | Was | Used for |
| --- | --- | --- | --- |
| `label` | 12 / 16, mono, 0.12em | 11, 0.16em | kickers, nav, buttons |
| `body-sm` | 14 / 20 | 14 / 22.75 | hints and notes |
| `body` | 15 / 22 | 15.2 / 24.7 | the explanation |
| `option` | 16 / 24 | 15.2 / 20.9 | an answer option |
| `option-dense` | 14 / 20 | — | options when one is over 56 characters |
| `brand` | 22 / 28 (24 / 32 wide) | 24 / 32 | the wordmark |
| `heading` | 22 / 28 | 24 and 20 | popup titles, sections |
| `title` | 28 / 34 | 30 / 36 | page headings |
| `question-lg` | 28 / 34 (36 / 44 wide) | 28 / 35 | questions up to 90 characters |
| `question-md` | 24 / 30 (30 / 38 wide) | — | 91 to 140 |
| `question-sm` | 21 / 27 (26 / 33 wide) | — | over 140 |
| `stat` | 56 / 56 (72 / 72 wide) | 72 / 72 | the Elo and done numbers |

Reasons, where the choice is not obvious:

- **The question steps down by length instead of shrinking for everyone.** 61%
  of the bank is 90 characters or fewer and looks as it does today; 9% is over
  140 and gets the smallest step. The worst case goes from six lines (210 px)
  to four (108 px) at 360 px. The step is a pure function of the character
  count (`questionStep`), so it is the same on the server render, on the web and
  on native, and it never depends on measuring the screen.
- **Options got bigger, not smaller, for most questions.** 16 px is the
  comfortable floor for something you read and tap, and a one-line option at
  16 / 24 with its padding is a 48 px row. The dense step only applies when an
  option would run to three lines, and all four share it, so sizes never mix.
- **The label is 12 px with tighter tracking.** It takes almost exactly the
  width of the old 11 px at 0.16em (8.6 against 8.4 px a character) and is
  easier to read. This is the one place #166's "make it bigger" survives,
  because it costs no space.
- **The explanation keeps its size and loses leading.** 1.625 was generous for a
  42 character line; 22 px saves 30 px on a long explanation.
- **Wide screens are untouched in spirit**: from 640 px the question is 36 px
  as before, with the same two steps down.

### Spacing and targets

- Everything sits on a 4 px grid. Named distances: `gutter` 20 (16 under
  360 px wide, which gives a 320 px phone 288 px of text instead of 280),
  `target` 44, `masthead` 48.
- The masthead is 48 px, down from 65, and it is one component for every
  screen and the loading frame, so the frame swap no longer moves the page.
- Small things stay drawn small and get a 44 px area around them (`hit`, a
  centred `::after`): the wordmark, cats, the gear, Learn, the text links.
  Buttons are 48 or 44 tall. Option rows are at least 44.

### The question screen

```
 Endless AI          elo 921  cats  ⚙      48
 ──────────────────────────────────────
 The question, 28 / 24 / 21 by length

 [A  option                          ]     rows of 48, or 44 when dense
 [B  option                          ]
 [C  option                          ]
 [D  option                          ]

 The explanation, the part that scrolls.
 learn →
 ──────────────────────────────────────    pinned to the bottom of the screen
 not quite                      [ next ]
```

- **Next is pinned to the bottom of the screen.** After a pick the verdict and
  Next sit in a bar that sticks to the bottom edge. It is in the same place
  under the thumb for a one-line question and for one at every cap, at every
  screen size, with or without the explanation. The explanation is the only
  thing that scrolls, and it fades out under the bar instead of being cut
  mid-line.
- **Nothing moves under the thumb on the reveal.** The options keep their size
  and place; the verdict is colour. The bar takes no tap for its first 250 ms
  (`arm`), because it can appear right where the option was tapped and a double
  tap must not also press Next.
- **A long question cannot hide its explanation completely.** If the options
  end at the bar, the page moves up by at most 120 px so the first three lines
  of the explanation show. It never moves further than that: carrying the
  answer the player just picked off the screen would be worse.
- **The verdict is in the bar and takes its colour.** "not quite" is in the fail
  colour now; it was the same lime as "correct".
- **Learn belongs to the explanation**, at its end, not beside Next. Next has
  the bar to itself, so there is nothing to mis-tap next to it.
- On a wide screen the bar sits under the content rather than at the bottom of
  a tall window, and still sticks if the page is longer than the window.

### The Learn setting

"Explanations" on the profile, on by default, stored as
`endless-ai:settings:v1` (`{ explanations: boolean }`) through
`src/lib/web/storage.ts` with `sanitizeSettings`, and listed in the privacy
notice. Off, the reveal is the verdict and Next, and the bar gains a "why"
button that opens the explanation and Learn for that one question. So the
choice is not between learning and speed: a player who turns it off still has
it one tap away on the question that surprised them.

## After

| Right after an answer is picked | Installed | In a tab |
| --- | --- | --- |
| Next is on screen | 40 of 40 (was 6) | 40 of 40 (was 3) |
| Some of the explanation is on screen | 37 of 40 (was 31) | 34 of 40 (was 25) |
| All four options were on screen before the pick | 39 of 40 (was 36) | 35 of 40 (was 29) |

| Case at 360x800 | Question | Page height | Options end at |
| --- | --- | --- | --- |
| typical | 3 lines, unchanged | 818 → 800 | 470 → 414 |
| worst | 6 lines → 4 | 1172 → 887 | 700 → 484 |
| long question | 8 lines → 5 | 1117 → 850 | 645 → 447 |
| long options | 5 lines, smaller | 1105 → 848 | 707 → 511 |
| long explanation | 3 lines, unchanged | 1050 → 935 | 553 → 510 |

Small touch targets: 525 findings across the audit before, none after. (The
audit reports one category row at 393x873; it is cut by the bottom of the
screen, not small.)

What is still not solved, and should not be claimed:

- **320x568 does not fit the worst cases.** With four 70 character options the
  options end at 551 px on a 568 px screen, so the explanation starts about
  70 px below the top of the bar, further than the peek is allowed to go.
  Next is on screen and the page scrolls. Fitting it would take truncating
  options or a smaller size than 14 px, and neither is worth it for that size.
- **In a tab, the worst five of forty still need a scroll to see option D**
  before answering. The caps in `LENGTH_CAPS` promise "one question on one
  phone screen with all four options visible"; that holds installed at 360 px
  and up, and not in a 360x670 tab for a question near every cap at once.
  Lowering the option cap to about 60 would close it. That is a content
  decision (200 options are over 60 today), so it is noted, not done.
- **The profile is 5% longer** (1035 → 1092 px at 360x800): it gained the
  settings row. The categories page is slightly shorter. Neither was
  redesigned; #152 and #153 own those.
- **The landing page keeps its own display sizes.** It is a promotional page
  with a different job, and it was not audited.
- **The native app has not adopted the tokens.** `apps/mobile` was left alone
  on purpose (web first). The module is reachable from it as
  `@shared/lib/design/tokens`.

## Reproducing

```bash
NEXT_PUBLIC_CONVEX_URL=https://ci-offline.invalid npm run build
npx next start -p 3261 &
npm run audit:phone -- --tag after            # measurements + raw screenshots in .phone-audit/
npm run audit:phone -- --tag before --base http://127.0.0.1:3262   # an older build, served elsewhere
npm run audit:phone -- --compose              # pairs into docs/screenshots/148/
```

The screenshots are what the screen shows right after the tap, with no
scrolling by hand, and without the film grain (it is noise in a PNG).
`…-tab.png` files are the browser-tab height.
