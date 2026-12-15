import { type SeedQuestion, expect, seed, test } from "./fixtures";

/**
 * The error boundaries (#68): a render error lands on the site's error page,
 * not a white screen, and an unknown address on its own not-found page, not
 * Next's black Arial default.
 */

/** The wikipedia title whose link, built during the quiz render, is made to throw. */
const POISON = "E2E_render_error";

const POISONED: SeedQuestion = {
  id: "con-9101",
  text: "This question exists so that rendering it throws.",
  options: ["one", "two", "three", "four"],
  answer: "four",
  explanation: "Rendering this question throws on purpose, to exercise the error page.",
  source: { kind: "wikipedia", title: POISON, label: "Wikipedia" },
};

test.describe("error pages (#68)", () => {
  test("a thrown render error shows the error page, not a white screen", async ({ page }) => {
    await seed(page, { questions: [POISONED] });
    // The quiz builds the Learn link during render (`sourceHref`), and nothing
    // else on the page encodes this title, so only that render throws. The app
    // ships no switch for this: the build under test is the production one.
    await page.addInitScript((poison) => {
      const encode = window.encodeURIComponent;
      window.encodeURIComponent = (value) => {
        if (value === poison) throw new Error("e2e: forced render error");
        return encode(value);
      };
    }, POISON);
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "This screen hit an error" })).toBeVisible();
    await expect(page.getByText("something broke", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "try again" })).toBeVisible();
    await expect(page.locator("main").getByRole("link", { name: "back to the game →" })).toBeVisible();
    // The site's frame, not a blank document.
    await expect(page.locator("header")).toContainText("Endless AI");
  });

  test("an unknown route shows the custom not-found page", async ({ page }) => {
    await seed(page);
    const response = await page.goto("/no-such-page");

    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "No question lives here" })).toBeVisible();
    await expect(page.getByText("404 · not found", { exact: true })).toBeVisible();
    await expect(page.getByText("This page could not be found")).toHaveCount(0);

    await page.locator("main").getByRole("link", { name: "back to the game" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
