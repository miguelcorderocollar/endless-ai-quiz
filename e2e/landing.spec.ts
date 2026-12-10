import { HEADLINE } from "../src/lib/landing/copy";
import { expect, expectPlaying, seed, test } from "./fixtures";

/**
 * The landing page (`/landing`): its headline, the sample question in the hero
 * answers and reveals, the one action leads to the quiz, and the page raises no
 * CSP violation (it is self-hosted like the rest of the web, so a stray
 * external font or image would show up here).
 *
 * The sample question and the counts come from the real bank at build time, so
 * nothing here asserts a number or a question's wording: any option is picked
 * and only the reveal's shape is checked. The quiz the action lands on is the
 * fixture's seeded bank, with Convex cut off as everywhere else.
 */

async function recordViolations(page: import("@playwright/test").Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction("reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      void (window as unknown as { reportViolation: (t: string) => void }).reportViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  });
  return violations;
}

test("/landing shows its headline, plays a sample question and leads to the quiz, under the CSP", async ({
  page,
}) => {
  await seed(page);
  const violations = await recordViolations(page);

  const response = await page.goto("/landing");
  expect(response?.headers()["content-security-policy"]).toContain("default-src 'self'");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
  await expect(page.getByText(/Android and iOS apps/)).toBeVisible();

  // No sideways scroll on a phone.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // The try-one question: a pick reveals the verdict, the reason and the Elo.
  const sample = page.getByRole("region", { name: "a sample question" });
  const options = sample.locator("ul li button");
  await expect(options).toHaveCount(4);
  await options.first().click();
  await expect(sample.getByTestId("sample-verdict")).toHaveText(/^(correct|not quite)$/);
  await expect(sample.getByText(/1000 → \d+/)).toBeVisible();
  await expect(options.first()).toBeDisabled();
  await expect(sample.getByRole("link", { name: /keep playing/ })).toBeFocused();

  await page.waitForLoadState("networkidle");
  expect(violations).toEqual([]);

  await page.getByRole("link", { name: "play now" }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await expectPlaying(page);
  expect(violations).toEqual([]);
});

test("/landing is indexable, canonical and has a self-hosted share card", async ({ page, request }) => {
  await seed(page);
  await page.goto("/landing");
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/landing$/);
  const content = (property: string) =>
    page.locator(`meta[property="${property}"]`).first().getAttribute("content");
  expect(await content("og:title")).toContain("Endless AI");
  expect(await content("og:description")).toMatch(/source/);
  const image = await content("og:image");
  expect(image).toBeTruthy();
  const imageResponse = await request.get(new URL(image!).pathname + new URL(image!).search);
  expect(imageResponse.ok()).toBe(true);
  expect(imageResponse.headers()["content-type"]).toBe("image/png");
});

for (const path of ["/landing/a", "/landing/b", "/landing/c"]) {
  test(`${path}, a retired review route, is gone`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
  });
}
