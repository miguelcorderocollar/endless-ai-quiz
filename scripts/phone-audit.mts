import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { encodeQuestion } from "../src/lib/questions/bankCodec.ts";
import type { Question } from "../src/lib/questions/schema.ts";
import { Fail, parseCli, runMain } from "./lib/cli.mts";
import { loadBankStrict } from "./lib/content.mts";

/**
 * The phone audit behind `docs/design/phone-scale.md` (#148): how the quiz,
 * the reveal, the profile and the categories fit the most common phone sizes,
 * with real questions from the bank at its extremes.
 *
 * It drives a running production build (`npx next start -p <port>`), serves a
 * one-question `/bank.json` per case the way `e2e/fixtures.ts` does, and
 * writes fold screenshots plus a JSON of measurements. Run it once on the old
 * build (`--tag before`), once on the new (`--tag after`), then `--compose`
 * pairs them side by side under `docs/screenshots/148/`.
 *
 * Local only: never in `verify` or CI. The layout rules it measures are pinned
 * by `e2e/phone-fit.spec.ts`, which uses hand-shaped questions at the caps.
 */

/**
 * Screen sizes in CSS px. The first five are StatCounter's top mobile
 * resolutions (worldwide, mid-2026); 320x568 is the small floor, 412x915 the
 * common large Android and 430x932 the large iPhone.
 */
export const SCREENS = [
  { width: 320, height: 568 },
  { width: 360, height: 800 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 393, height: 873 },
  { width: 412, height: 915 },
  { width: 414, height: 896 },
  { width: 430, height: 932 },
] as const;

/**
 * A browser tab shows less than the screen: the status bar, the address bar
 * and the system navigation take roughly this much on Android Chrome and iOS
 * Safari with their bars showing. Every size is audited twice: the whole
 * screen (the installed app) and the screen minus this (a browser tab, which
 * is how a first visit arrives).
 */
export const BROWSER_CHROME = 130;

const MODES = ["installed", "tab"] as const;
type Mode = (typeof MODES)[number];

function viewportOf(screen: { width: number; height: number }, mode: Mode) {
  return { width: screen.width, height: mode === "tab" ? screen.height - BROWSER_CHROME : screen.height };
}

/** Real questions, picked by `docs/design/phone-scale.md` from the bank's length distribution. */
export const CASES = [
  { key: "typical", id: "hst-0035", note: "median question, options and explanation" },
  { key: "worst", id: "hwr-0025", note: "long question, four 70+ character options, 472 character explanation" },
  { key: "long-question", id: "pro-0022", note: "198 character question, short options" },
  { key: "long-options", id: "pap-0049", note: "four options of 71 to 79 characters" },
  { key: "long-explanation", id: "con-0030", note: "497 character explanation" },
] as const;

/** The sizes and cases that get a screenshot; every size and case is measured. */
const SHOT_SCREENS = new Set(["320x568", "360x800", "390x844", "412x915"]);
/** Tab-height screenshots: the two most common phones, as a browser shows them. */
const SHOT_TAB_SCREENS = new Set(["360x800", "390x844"]);
const SHOT_CASES = new Set(["typical", "worst"]);
/** The remaining cases are shot once, at the most common Android size. */
const EXTRA_SHOT_SCREEN = "360x800";

type Measure = {
  page: string;
  case: string;
  state: string;
  /** The screen size, and whether the viewport is all of it or a browser tab's share. */
  screen: string;
  mode: Mode;
  /** Total document height: above the screen height means the page scrolls. */
  docHeight: number;
  /** Bottom edge of the last option, from the top of the document. */
  optionsBottom: number | null;
  /** Viewport-relative bottom of Next right after the reveal, before any scroll by hand. */
  nextBottom: number | null;
  /** Whether Next is fully on screen right after the reveal. */
  nextVisible: boolean | null;
  /** How many pixels of explanation are on screen right after the reveal. */
  explanationOnScreen: number | null;
  questionFont: string | null;
  questionLines: number | null;
  optionFont: string | null;
  mastheadHeight: number | null;
  /** Links and buttons whose 44x44 touch area is not theirs, as "name WxH". */
  smallTargets: string[];
};

function seedBank(question: Question) {
  return {
    version: "audit0000001",
    generatedAt: "2026-01-01T00:00:00.000Z",
    count: 1,
    questions: [encodeQuestion(question)],
  };
}

async function newContext(
  browser: Browser,
  screen: { width: number; height: number },
  question: Question,
  storage: Record<string, string>,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: screen,
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
  });
  await context.route("**/bank.json", (route) =>
    route.fulfill({ json: seedBank(question), headers: { "cache-control": "no-store" } }),
  );
  // tsx (esbuild, keepNames) wraps the helpers inside `page.evaluate` in
  // `__name(...)`, which only exists in Node. Give the page a no-op twin.
  await context.addInitScript("globalThis.__name = (fn) => fn;");
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
  }, storage);
  return context;
}

/** What is measured in the page: geometry only, so it reads old and new markup alike. */
async function measure(page: Page): Promise<Omit<Measure, "page" | "case" | "state" | "screen" | "mode">> {
  return page.evaluate(() => {
    const rect = (el: Element | null) => el?.getBoundingClientRect() ?? null;
    const h1 = document.querySelector("main h1");
    const options = [...document.querySelectorAll("main ul li button")];
    const lastOption = rect(options.at(-1) ?? null);
    const next = [...document.querySelectorAll("button")].find((b) => /^next/.test(b.textContent ?? ""));
    const nextRect = rect(next ?? null);
    const explanation = document.querySelector("[data-testid='explanation']") ?? document.querySelector("[data-testid='verdict'] + p");
    const explanationRect = rect(explanation);
    const style = (el: Element | null) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return `${parseFloat(s.fontSize)}/${parseFloat(s.lineHeight)}`;
    };
    const lines = (el: Element | null) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return Math.round(el.getBoundingClientRect().height / parseFloat(s.lineHeight));
    };

    // A target owns its touch area when a 44x44 square centred on it hits it
    // (or a descendant) at the centre and all four corners. This reads padded
    // boxes and `::after` hit areas the same way.
    const owns = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return true;
      if (r.bottom < 0 || r.top > window.innerHeight) return true; // off screen: not probed
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const half = 21.5;
      // Covered at its centre (scrolled under the action bar): not a size question.
      const centre = document.elementFromPoint(cx, cy);
      if (centre === null || !(centre === el || el.contains(centre))) return true;
      const points = [
        [cx - half, cy - half],
        [cx + half, cy - half],
        [cx - half, cy + half],
        [cx + half, cy + half],
      ];
      return points.every(([x, y]) => {
        if (x! < 0 || y! < 0 || x! >= window.innerWidth || y! >= window.innerHeight) return true;
        const hit = document.elementFromPoint(x!, y!);
        if (hit === null) return false;
        if (hit === el || el.contains(hit)) return true;
        // Under something pinned (the action bar): covered there, not too small.
        for (let node: Element | null = hit; node; node = node.parentElement) {
          const position = getComputedStyle(node).position;
          if (position === "sticky" || position === "fixed") return true;
        }
        return false;
      });
    };
    const smallTargets = [...document.querySelectorAll("a, button")]
      .filter((el) => !(el as HTMLButtonElement).disabled && !owns(el))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 24);
        return `${name} ${Math.round(r.width)}x${Math.round(r.height)}`;
      });

    const fold = nextRect && nextRect.top < window.innerHeight ? Math.min(nextRect.top, window.innerHeight) : window.innerHeight;
    return {
      docHeight: document.documentElement.scrollHeight,
      optionsBottom: lastOption ? Math.round(lastOption.bottom + window.scrollY) : null,
      nextBottom: nextRect ? Math.round(nextRect.bottom) : null,
      nextVisible: nextRect ? nextRect.top >= 0 && nextRect.bottom <= window.innerHeight : null,
      explanationOnScreen: explanationRect
        ? Math.max(0, Math.round(Math.min(explanationRect.bottom, fold) - Math.max(explanationRect.top, 0)))
        : null,
      questionFont: style(h1),
      questionLines: lines(h1),
      optionFont: style(options[0]?.querySelector("span") ?? null),
      mastheadHeight: rect(document.querySelector("header"))?.height ?? null,
      smallTargets,
    };
  });
}

const PROGRESS = JSON.stringify({
  rating: 1000,
  answered: 5,
  correct: 2,
  streak: 2,
  lastPlayed: "2026-12-01T00:00:00.000Z",
  completed: [],
  recent: [],
});

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  // Entrance animations (`rise`, `stagger`) end within half a second.
  await page.waitForTimeout(700);
}

async function shoot(page: Page, file: string): Promise<void> {
  // The film grain is noise: it bloats a PNG tenfold and says nothing about layout.
  await page.screenshot({ path: file, style: "body::after { display: none !important; }" });
}

async function auditRun(base: string, tag: string, raw: string, settingsOff: boolean): Promise<Measure[]> {
  const bank = loadBankStrict();
  const byId = new Map(bank.questions.map((q) => [q.id, q]));
  const measures: Measure[] = [];
  mkdirSync(join(raw, tag), { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const item of CASES) {
      const question = byId.get(item.id);
      if (!question) throw new Fail(`${item.id} is not in content/questions; pick another case`);
      for (const [screen, mode] of SCREENS.flatMap((s) => MODES.map((m) => [s, m] as const))) {
        const size = `${screen.width}x${screen.height}`;
        const viewport = viewportOf(screen, mode);
        const name = mode === "tab" ? `${viewport.width}x${viewport.height}-tab` : size;
        const wantShot =
          mode === "tab"
            ? SHOT_TAB_SCREENS.has(size) && SHOT_CASES.has(item.key)
            : (SHOT_SCREENS.has(size) && SHOT_CASES.has(item.key)) ||
              (size === EXTRA_SHOT_SCREEN && !SHOT_CASES.has(item.key));
        const storage: Record<string, string> = {
          "endless-ai:progress:v1": PROGRESS,
          "endless-ai:elo-explained:v1": "1",
        };
        if (settingsOff) storage["endless-ai:settings:v1"] = JSON.stringify({ explanations: false });
        const context = await newContext(browser, viewport, question, storage);
        const page = await context.newPage();
        const suffix = settingsOff ? "-explanations-off" : "";
        try {
          await page.goto(base, { waitUntil: "networkidle" });
          await page.locator("main ul li button").first().waitFor();
          await settle(page);
          if (!settingsOff) {
            measures.push({ page: "quiz", case: item.key, state: "question", screen: size, mode, ...(await measure(page)) });
            if (wantShot) await shoot(page, join(raw, tag, `quiz-${item.key}-question-${name}.png`));
          }

          // A wrong pick: both the fail and the signal fills are on screen.
          const wrong = page.locator("main ul li button").filter({ hasNotText: question.answer }).first();
          await wrong.click();
          await page.getByRole("button", { name: /^next/ }).waitFor();
          await settle(page);
          measures.push({
            page: "quiz",
            case: item.key,
            state: `revealed${suffix}`,
            screen: size,
            mode,
            ...(await measure(page)),
          });
          if (wantShot) await shoot(page, join(raw, tag, `quiz-${item.key}-revealed${suffix}-${name}.png`));
        } finally {
          await context.close();
        }
      }
    }

    if (!settingsOff) {
      const typical = byId.get(CASES[0].id)!;
      for (const screen of SCREENS) {
        const size = `${screen.width}x${screen.height}`;
        for (const path of ["profile", "categories"] as const) {
          const context = await newContext(browser, screen, typical, {
            "endless-ai:progress:v1": PROGRESS,
          });
          const page = await context.newPage();
          try {
            await page.goto(`${base}/${path}`, { waitUntil: "networkidle" });
            await page.locator("main h1").waitFor();
            await settle(page);
            measures.push({ page: path, case: "-", state: "-", screen: size, mode: "installed", ...(await measure(page)) });
            if (size === "360x800" || size === "390x844") await shoot(page, join(raw, tag, `${path}-${size}.png`));
          } finally {
            await context.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
  return measures;
}

/** One image per pair: before on the left, after on the right, both at their real size. */
async function compose(raw: string, out: string): Promise<number> {
  mkdirSync(out, { recursive: true });
  const names = new Set<string>();
  const { readdirSync } = await import("node:fs");
  for (const tag of ["before", "after"]) {
    if (!existsSync(join(raw, tag))) throw new Fail(`no ${tag} screenshots in ${raw}; run --tag ${tag} first`);
    for (const file of readdirSync(join(raw, tag))) if (file.endsWith(".png")) names.add(file);
  }
  const data = (file: string) => `data:image/png;base64,${readFileSync(file).toString("base64")}`;
  const browser = await chromium.launch();
  let written = 0;
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    for (const name of [...names].sort()) {
      const sides = (["before", "after"] as const)
        .map((tag) => ({ tag, file: join(raw, tag, name) }))
        .filter((side) => existsSync(side.file));
      const width = Number(/-(\d+)x\d+\.png$/.exec(name)?.[1] ?? 360);
      const figures = sides
        .map(
          (side) =>
            `<figure><figcaption>${sides.length === 2 ? side.tag : `${side.tag} only`}</figcaption><img width="${width}" src="${data(side.file)}"></figure>`,
        )
        .join("");
      await page.setContent(
        `<!doctype html><style>
          body { margin: 0; background: #1b1d21; font: 12px/16px ui-monospace, monospace; color: #c9ccd1; }
          main { display: inline-flex; gap: 16px; padding: 16px; }
          figure { margin: 0; } figcaption { margin-bottom: 8px; letter-spacing: 0.12em; text-transform: uppercase; }
          img { display: block; outline: 1px solid #3a3e45; }
        </style><main>${figures}</main>`,
      );
      await page.locator("main").screenshot({ path: join(out, name) });
      written++;
    }
  } finally {
    await browser.close();
  }
  return written;
}

function summary(measures: Measure[]): string {
  const rows = measures
    .filter((m) => m.page === "quiz")
    .map(
      (m) =>
        `${m.case.padEnd(17)} ${m.state.padEnd(26)} ${m.screen.padEnd(8)} ${m.mode.padEnd(9)} doc ${String(m.docHeight).padStart(5)}  q ${String(m.questionFont).padEnd(8)} x${m.questionLines}  next ${m.nextVisible === null ? "-" : m.nextVisible ? "on screen" : "BELOW"}  expl ${m.explanationOnScreen ?? "-"}px  small ${m.smallTargets.length}`,
    );
  return rows.join("\n");
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseCli(
    "phone-audit",
    {
      base: { type: "string" },
      tag: { type: "string" },
      raw: { type: "string" },
      out: { type: "string" },
      compose: { type: "boolean" },
    },
    argv,
  );
  const raw = values.raw ?? join(process.cwd(), ".phone-audit");
  if (values.compose) {
    const written = await compose(raw, values.out ?? join(process.cwd(), "docs", "screenshots", "148"));
    console.log(`Wrote ${written} side-by-side images`);
    return 0;
  }
  const tag = values.tag;
  if (tag !== "before" && tag !== "after") throw new Fail("--tag must be before or after");
  const base = values.base ?? "http://127.0.0.1:3261";
  const measures = await auditRun(base, tag, raw, false);
  // The Learn toggle exists only in the new build.
  if (tag === "after") measures.push(...(await auditRun(base, tag, raw, true)));
  writeFileSync(join(raw, `${tag}.json`), `${JSON.stringify(measures, null, 2)}\n`);
  console.log(summary(measures));
  console.log(`\n${measures.length} measurements in ${join(raw, `${tag}.json`)}`);
  return 0;
}

await runMain(import.meta, main);
