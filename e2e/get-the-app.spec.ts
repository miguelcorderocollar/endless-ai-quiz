import type { Page } from "@playwright/test";

import { expect, expectPlaying, seed, test, type SeedQuestion } from "./fixtures";

/**
 * "Get the app" on the profile (#117). The web is guest-only, so the profile
 * always says where progress lives (this browser) and where rank will (the
 * app), and after ten answers it offers the app. Until a store listing exists
 * the target is the "coming soon" section of /landing (`GET_THE_APP`).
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

/**
 * Bumps the stored answer count in place. The seed's init script runs on every
 * navigation, so a reload would put the seeded count back; this goes after it.
 */
async function setAnswered(page: Page, answered: number) {
  await page.addInitScript((count) => {
    const key = "endless-ai:progress:v1";
    const stored = window.localStorage.getItem(key);
    if (stored) window.localStorage.setItem(key, JSON.stringify({ ...JSON.parse(stored), answered: count }));
  }, answered);
}

const cta = (page: Page) => page.getByRole("region", { name: "Get the app" });
const note = (page: Page) =>
  page.getByRole("note").filter({ hasText: "Your progress lives in this browser." });

test.describe("get the app", () => {
  test("stays quiet before ten answers, while the note is always there", async ({ page }) => {
    await seed(page, { answered: 9 });
    await page.goto("/profile");
    await expect(page.getByText(/9 answered/)).toBeVisible();

    await expect(note(page)).toContainText("Rank lives in the app, coming soon.");
    await expect(note(page).getByRole("link", { name: "coming soon" })).toHaveAttribute(
      "href",
      "/landing#apps",
    );
    await expect(cta(page)).toHaveCount(0);
  });

  test("appears on the profile after the tenth answer and leads to the info page", async ({
    page,
  }) => {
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
    await expect(cta(page)).toBeVisible();
    // Never presented as an account or a rank the web holds.
    await expect(cta(page)).toContainText("Your rating here counts in this browser only.");

    const link = cta(page).getByRole("link", { name: "see what's coming" });
    await expect(link).toHaveAttribute("href", "/landing#apps");
    await link.click();

    // Not a dead link: the section it names is there and says what is coming.
    await expect(page).toHaveURL(/\/landing#apps$/);
    const apps = page.getByRole("region", { name: "Android and iOS apps" });
    await expect(apps).toBeVisible();
    await expect(apps).toContainText("coming soon");
    await expect(apps).toBeInViewport();
  });

  test("dismissing it is remembered, and the note keeps a way back", async ({ page }) => {
    await seed(page, { answered: 10 });
    await page.goto("/profile");
    await expect(cta(page)).toBeVisible();

    await cta(page).getByRole("button", { name: "dismiss get the app" }).click();
    await expect(cta(page)).toHaveCount(0);

    await page.reload();
    await expect(page.getByText(/10 answered/)).toBeVisible();
    await expect(note(page)).toBeVisible();
    await expect(cta(page)).toHaveCount(0);

    // More answers do not bring it back.
    await setAnswered(page, 40);
    await page.reload();
    await expect(page.getByText(/40 answered/)).toBeVisible();
    await expect(cta(page)).toHaveCount(0);
    await expect(note(page).getByRole("link", { name: "coming soon" })).toBeVisible();
  });

  test("sits alongside the install row, which a dismissal leaves alone", async ({ page }) => {
    await seed(page, { answered: 10 });
    await page.goto("/profile");
    await expect(cta(page)).toBeVisible();
    await expect(page.getByText("app", { exact: true })).toBeVisible();

    await cta(page).getByRole("button", { name: "dismiss get the app" }).click();
    await expect(page.getByText("app", { exact: true })).toBeVisible();
  });
});
