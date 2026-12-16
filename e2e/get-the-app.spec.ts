import type { Page } from "@playwright/test";

import { expect, expectPlaying, seed, test, type SeedQuestion } from "./fixtures";

/**
 * "Get the app" on the profile (#117). The web is guest-only, so the profile
 * always says where progress lives (this browser) and where rank lives (the
 * app, coming soon). There is no store listing yet (`GET_THE_APP.url` is
 * null), so the profile does not offer the app at all: no card, however many
 * questions have been answered, and no dismiss state. The card itself, with a
 * URL set, is covered by the unit tests of its gate (`getTheApp.test.ts`),
 * because the shipped build cannot be given a store URL from a spec.
 */

/** Ten questions, so ten real answers never run out of play. */
const BANK: SeedQuestion[] = Array.from({ length: 10 }, (_, i) => ({
  id: `con-92${String(i).padStart(2, "0")}`,
  text: `Get-the-app question number ${i}: which option is right?`,
  options: [`Right ${i}`, `Wrong A${i}`, `Wrong B${i}`, `Wrong C${i}`],
  answer: `Right ${i}`,
  explanation: "A question shaped for the spec; only the count of answers matters here.",
  source: { kind: "none" as const },
}));

const cta = (page: Page) => page.getByRole("region", { name: "Get the app" });
const note = (page: Page) =>
  page.getByRole("note").filter({ hasText: "Your progress lives in this browser." });

test.describe("get the app", () => {
  test("the note says where progress and rank live, and links to coming soon", async ({
    page,
  }) => {
    await seed(page, { answered: 3 });
    await page.goto("/profile");
    await expect(page.getByText(/3 answered/)).toBeVisible();

    await expect(note(page)).toContainText("Rank lives in the app, coming soon.");
    const soon = note(page).getByRole("link", { name: "coming soon" });
    await expect(soon).toHaveAttribute("href", "/landing#apps");
    await soon.click();

    // Not a dead link: the section it names is there and says what is coming.
    await expect(page).toHaveURL(/\/landing#apps$/);
    const apps = page.getByRole("region", { name: "Android and iOS apps" });
    await expect(apps).toBeVisible();
    await expect(apps).toContainText("coming soon");
    await expect(apps).toBeInViewport();
  });

  test("no card after ten real answers, and nothing remembered", async ({ page }) => {
    // Ten real picks, not a seeded count.
    await seed(page, { questions: BANK });
    await page.goto("/");
    for (let i = 0; i < 10; i++) {
      await expectPlaying(page);
      await page.locator("main ul li button").filter({ hasText: /Right \d/ }).click();
      await expect(page.getByText("correct", { exact: true })).toBeVisible();
      if (i < 9) await page.getByRole("button", { name: /^next/ }).click();
    }

    await page.goto("/profile");
    await expect(page.getByText(/10 answered/)).toBeVisible();
    await expect(note(page)).toBeVisible();

    // The app is not out: no card, no ×, no banner, and no dismiss state.
    await expect(cta(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Get the app" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "dismiss get the app" })).toHaveCount(0);
    const keys = await page.evaluate(() => Object.keys(window.localStorage));
    expect(keys.filter((key) => key.includes("app-cta"))).toEqual([]);
  });

  test("stays out of the way of the install row", async ({ page }) => {
    await seed(page, { answered: 40 });
    await page.goto("/profile");
    await expect(page.getByText(/40 answered/)).toBeVisible();
    await expect(cta(page)).toHaveCount(0);
    await expect(page.getByText("app", { exact: true })).toBeVisible();
  });
});
