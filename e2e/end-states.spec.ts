import { type SeedQuestion, QUESTION, expect, seed, test } from "./fixtures";

/**
 * The three ends of play (#68), each with its own words. They used to share
 * "Every question, answered right", so a player with a one-category filter was
 * told they had finished the quiz, and a dead connection looked like a win.
 */

const HISTORY: SeedQuestion = {
  id: "hst-9001",
  category: "history",
  text: "Which conference in 1956 is often named as the founding event of AI as a field?",
  options: ["NeurIPS", "Dartmouth workshop", "Macy conferences", "AAAI"],
  answer: "Dartmouth workshop",
  explanation: "The 1956 Dartmouth Summer Research Project gave the field its name.",
};

const FILTER_KEY = "endless-ai:filter:v1";

async function useFilter(page: import("@playwright/test").Page, categories: string[]) {
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, JSON.stringify(value)),
    { key: FILTER_KEY, value: categories },
  );
}

test.describe("end states (#68)", () => {
  test("a spent bank says the whole bank is done", async ({ page }) => {
    await seed(page, { questions: [QUESTION], done: [QUESTION.id] });
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "Every question, answered right" })).toBeVisible();
    await expect(page.getByText("bank complete", { exact: true })).toBeVisible();
    await expect(page.getByText(/That is the whole bank/)).toBeVisible();
    await expect(page.getByRole("link", { name: "see your done list" })).toBeVisible();
    await expect(page.getByRole("button", { name: "play everything" })).toHaveCount(0);
  });

  test("a spent category filter names the category and offers the rest", async ({ page }) => {
    await seed(page, { questions: [HISTORY, QUESTION], done: [HISTORY.id] });
    await useFilter(page, ["history"]);
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "Every History question, answered right" }),
    ).toBeVisible();
    await expect(page.getByText("category complete", { exact: true })).toBeVisible();
    await expect(page.getByText(/The rest of the bank still has questions/)).toBeVisible();
    await expect(page.getByText("Every question, answered right")).toHaveCount(0);

    // "play everything" clears the filter and plays the rest of the bank.
    await page.getByRole("button", { name: "play everything" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(QUESTION.text);
    await expect(page.locator("main ul li button")).toHaveCount(4);
  });

  test("a load failure says the questions did not come through and offers retry", async ({
    page,
    context,
  }) => {
    await seed(page);
    // Registered after `seed`, so it wins over the seeded bank.
    await context.route("**/bank.json", (route) => route.abort("failed"));
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "Couldn’t load the questions" })).toBeVisible();
    await expect(page.getByText("couldn’t load", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "retry" })).toBeVisible();
    await expect(page.getByText("Every question, answered right")).toHaveCount(0);
  });
});
