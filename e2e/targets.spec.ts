import type { Locator, Page } from "@playwright/test";

import { QUESTION, expect, expectPlaying, seed, test } from "./fixtures";

/**
 * Tap targets (#148): every interactive element in the masthead, the reveal and
 * the profile must own at least a 44x44 box at 360px.
 *
 * Icons and inline text actions get that box from a `::after` (the `hit`
 * utility) so their visual size and the layout around them stay put. A pseudo
 * element has no `boundingBox()`, so the spec asks the browser what a finger
 * would reach: for a 44x44 square centred on the element, every corner and the
 * centre must hit the element itself or something inside it. Buttons that grew
 * real padding pass the same test, so one assertion covers both.
 */

const TARGET = 44;

test.use({ viewport: { width: 360, height: 800 } });

async function reachable(page: Page, el: Locator): Promise<string | null> {
  return el.evaluate((node, size) => {
    const rect = node.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const half = size / 2 - 1;
    const label = (node.getAttribute("aria-label") ?? node.textContent ?? "").trim().slice(0, 30);
    const points: [number, number][] = [[0, 0], [-half, -half], [half, -half], [-half, half], [half, half]];
    for (const [dx, dy] of points) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) {
        return `${label}: ${size}px box leaves the viewport at (${Math.round(x)}, ${Math.round(y)})`;
      }
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(node === hit || node.contains(hit))) {
        return `${label}: ${Math.round(rect.width)}x${Math.round(rect.height)} does not own (${dx}, ${dy}) of its ${size}px box`;
      }
    }
    return null;
  }, TARGET);
}

async function expectTargets(page: Page, scope: Locator, minimum: number) {
  // Whole-page scroll is fine: elementFromPoint needs the element on screen.
  const targets = scope.locator("a:visible, button:visible");
  const count = await targets.count();
  expect(count, "interactive elements found").toBeGreaterThanOrEqual(minimum);
  const failures: string[] = [];
  for (let i = 0; i < count; i++) {
    const el = targets.nth(i);
    await el.scrollIntoViewIfNeeded();
    const failure = await reachable(page, el);
    if (failure) failures.push(failure);
  }
  expect(failures).toEqual([]);
}

test.describe("44px tap targets at 360px", () => {
  test("the masthead", async ({ page }) => {
    await seed(page);
    await page.goto("/");
    await expectPlaying(page);
    await expectTargets(page, page.locator("header"), 3);
  });

  test("the reveal", async ({ page }) => {
    await seed(page);
    await page.goto("/");
    await expectPlaying(page);
    await page.locator("main ul li button").nth(0).click();
    await expect(page.getByText(QUESTION.explanation)).toBeVisible();
    await expectTargets(page, page.locator("main .rise"), 2);
  });

  test("the profile", async ({ page }) => {
    await seed(page, { answered: 12 });
    await page.goto("/profile");
    await expect(page.getByText("elo rating", { exact: true })).toBeVisible();
    await expectTargets(page, page.locator("body"), 4);
  });
});
