import type { Page } from "@playwright/test";

import { expect, expectPlaying, seed, test, type SeedQuestion } from "./fixtures";

/**
 * The phone layout rules from `docs/design/phone-scale.md` (#148), pinned on
 * hand-shaped questions: one at every length cap (200 / 80 / 500 characters,
 * longer than anything in the bank) and one short.
 *
 * What must hold on every common phone size: Next is on screen the moment an
 * answer is picked, with no scrolling; nothing is wider than the screen; every
 * control is a 44 px touch target; and the explanation is the player's choice.
 */

const words = (length: number, seedWord: string) => {
  const base = `${seedWord} accelerators coolant benchmark transformer gradient `;
  return base.repeat(Math.ceil(length / base.length)).slice(0, length - 1).trimEnd().padEnd(length - 1, "x");
};

/** Every field at its cap (`LENGTH_CAPS`): the longest question the bank may ever hold. */
const CAP_QUESTION: SeedQuestion = {
  id: "con-9801",
  text: `${words(200, "Which")}?`,
  options: [`${words(80, "First")}a`, `${words(80, "Second")}b`, `${words(80, "Third")}c`, `${words(80, "Right")}d`],
  answer: `${words(80, "Right")}d`,
  explanation: `${words(500, "Because")}.`,
  source: { kind: "wikipedia", title: "Machine learning", label: "Wikipedia" },
};

const SHORT_QUESTION: SeedQuestion = {
  id: "con-9802",
  text: "Who coined the term artificial intelligence?",
  options: ["Alan Turing", "Marvin Minsky", "Claude Shannon", "John McCarthy"],
  answer: "John McCarthy",
  explanation: "John McCarthy used it in the 1955 proposal for the Dartmouth workshop.",
  source: { kind: "wikipedia", title: "John McCarthy (computer scientist)", label: "Wikipedia" },
};

/**
 * Screens in CSS px: the small floor, the most common Android and iPhone sizes
 * as a browser tab shows them (about 130 px less than the screen) and whole,
 * and the largest common phone.
 */
const SCREENS = [
  { width: 320, height: 568 },
  { width: 360, height: 670 },
  { width: 360, height: 800 },
  { width: 390, height: 714 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
];

const next = (page: Page) => page.getByRole("button", { name: /^next/ });
const options = (page: Page) => page.locator("main ul li button");

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    "nothing is wider than the screen",
  ).toBe(true);
}

/**
 * The names of the links and buttons on screen that do not own a 44x44 touch
 * area: a square that size centred on the target must hit it (or something
 * inside it) at the centre and all four corners. A bounding box would miss the
 * `hit` areas, which are `::after` boxes.
 */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const el of document.querySelectorAll("a, button")) {
      if ((el as HTMLButtonElement).disabled) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.bottom > window.innerHeight || r.top < 0) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const owns = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return true;
        const hit = document.elementFromPoint(x, y);
        return hit !== null && (hit === el || el.contains(hit));
      };
      // Scrolled under the action bar: covered there, not too small.
      if (!owns(cx, cy)) continue;
      const half = 21.5;
      const corners = [
        [cx - half, cy - half],
        [cx + half, cy - half],
        [cx - half, cy + half],
        [cx + half, cy + half],
      ];
      if (!corners.every(([x, y]) => owns(x!, y!))) {
        found.push((el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30));
      }
    }
    return found;
  });
}

for (const screen of SCREENS) {
  test(`${screen.width}x${screen.height}: a question at every cap keeps Next on screen`, async ({ page }) => {
    await page.setViewportSize(screen);
    await seed(page, { questions: [CAP_QUESTION], answered: 5 });
    await page.goto("/");
    await expectPlaying(page);

    // The longest question takes the smallest step and the options the dense one.
    await expect(page.getByRole("heading", { level: 1 })).toHaveAttribute("data-step", "sm");
    await expect(page.locator("main ul")).toHaveAttribute("data-density", "dense");
    await expectNoSidewaysScroll(page);

    // Picked without scrolling: the first option is on screen at every size.
    await options(page).first().click();
    await expect(next(page)).toBeInViewport({ ratio: 1 });
    // The verdict sits in the bar beside it, so it is on screen too.
    await expect(page.getByTestId("verdict")).toBeInViewport({ ratio: 1 });
    await expectNoSidewaysScroll(page);

    // Reading on does not lose it: at the very end of the page it is still there.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(next(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("link", { name: /^learn/ })).toBeInViewport();
  });
}

test("Next sits in the same place for a short question and for the longest one", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 670 });
  const bottoms: number[] = [];
  for (const question of [SHORT_QUESTION, CAP_QUESTION]) {
    await seed(page, { questions: [question], answered: 5 });
    await page.goto("/");
    await expectPlaying(page);
    await options(page).first().click();
    await expect(next(page)).toBeInViewport({ ratio: 1 });
    const box = await next(page).boundingBox();
    bottoms.push(Math.round(box!.y + box!.height));
    await page.context().unrouteAll();
  }
  expect(bottoms[0]).toBe(bottoms[1]);
  // Pinned to the bottom edge, with the bar's own inset under it.
  expect(670 - bottoms[0]!).toBeLessThanOrEqual(16);
});

test("a short question keeps the full size, and its options the regular one", async ({ page }) => {
  await seed(page, { questions: [SHORT_QUESTION], answered: 5 });
  await page.goto("/");
  await expectPlaying(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveAttribute("data-step", "lg");
  await expect(page.locator("main ul")).toHaveAttribute("data-density", "regular");
  // One-line options are still a full touch target tall.
  for (const box of await options(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(44);
  }
});

test("the action bar takes no tap for a moment, so a double tap cannot press Next", async ({ page }) => {
  await seed(page, { questions: [SHORT_QUESTION], answered: 5 });
  await page.goto("/");
  await expectPlaying(page);
  await options(page).first().click();
  await expect(page.getByTestId("action-bar")).toHaveCSS("animation-name", "arm");
  // And then it does: the bar is armed and Next moves on.
  await next(page).click();
  await expect(page.getByTestId("verdict")).toHaveCount(0);
});

test("44 px touch targets at 360 px: the quiz, the reveal, the profile, the categories", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await seed(page, { questions: [SHORT_QUESTION], answered: 5 });
  await page.goto("/");
  await expectPlaying(page);
  expect(await smallTargets(page), "quiz").toEqual([]);

  await options(page).first().click();
  await expect(next(page)).toBeVisible();
  // The bar is unarmed for 250 ms; the probe needs it to take hits.
  await expect.poll(() => smallTargets(page), { message: "reveal" }).toEqual([]);

  await page.goto("/profile");
  await expect(page.getByRole("switch", { name: /Explanations/ })).toBeVisible();
  expect(await smallTargets(page), "profile").toEqual([]);

  await page.goto("/categories");
  await expect(page.getByRole("button", { name: /^History/ })).toBeVisible();
  expect(await smallTargets(page), "categories").toEqual([]);
});

test("explanations are a setting: off hides the explanation and Learn until asked for", async ({ page }) => {
  await seed(page, { questions: [SHORT_QUESTION], answered: 5 });

  // On by default: the explanation and its Learn link open with the verdict.
  await page.goto("/");
  await expectPlaying(page);
  await options(page).first().click();
  await expect(page.getByTestId("explanation")).toContainText("Dartmouth workshop");
  await expect(page.getByRole("link", { name: /^learn/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "why" })).toHaveCount(0);

  // Turned off on the profile, and it says what that means.
  await page.goto("/profile");
  const toggle = page.getByRole("switch", { name: /Explanations/ });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(toggle).toContainText("Hidden");
  expect(
    await page.evaluate(() => window.localStorage.getItem("endless-ai:settings:v1")),
  ).toBe('{"explanations":false}');

  // It holds across a full reload: the reveal is the verdict and Next.
  await page.goto("/");
  await expectPlaying(page);
  await options(page).first().click();
  await expect(next(page)).toBeVisible();
  await expect(page.getByTestId("verdict")).toBeVisible();
  await expect(page.getByTestId("explanation")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^learn/ })).toHaveCount(0);

  // "why" opens this one explanation, and closes it again.
  const why = page.getByRole("button", { name: "why" });
  await expect(why).toHaveAttribute("aria-expanded", "false");
  await why.click();
  await expect(page.getByTestId("explanation")).toContainText("Dartmouth workshop");
  await expect(page.getByRole("link", { name: /^learn/ })).toBeVisible();
  await page.getByRole("button", { name: "hide" }).click();
  await expect(page.getByTestId("explanation")).toHaveCount(0);
});

test("a stored setting that is not a setting falls back to showing explanations", async ({ page }) => {
  await seed(page, { questions: [SHORT_QUESTION], answered: 5 });
  await page.addInitScript(() => window.localStorage.setItem("endless-ai:settings:v1", '{"explanations":"no"}'));
  await page.goto("/");
  await expectPlaying(page);
  await options(page).first().click();
  await expect(page.getByTestId("explanation")).toBeVisible();
});
