import { HEADLINES } from "../src/lib/landing/copy";
import { expect, expectPlaying, seed, test } from "./fixtures";

/**
 * The landing page (`/landing`, and the three directions under review). Each
 * route shows its headline, its one action leads to the quiz, and the page
 * raises no CSP violation: it is self-hosted like the rest of the web, so a
 * stray external font or image would show up here.
 *
 * Nothing asserts a number: the counts come from the real bank at build time,
 * and a spec must not depend on that. The bank is seeded and Convex is cut off,
 * as everywhere else, so the quiz the action lands on is the fixture's.
 */

const ROUTES = [
  { path: "/landing", headline: HEADLINES.a },
  { path: "/landing/a", headline: HEADLINES.a },
  { path: "/landing/b", headline: HEADLINES.b },
  { path: "/landing/c", headline: HEADLINES.c },
] as const;

for (const { path, headline } of ROUTES) {
  test(`${path} shows its headline and leads to the quiz, under the CSP`, async ({ page }) => {
    await seed(page);
    const violations: string[] = [];
    await page.exposeFunction("reportViolation", (text: string) => violations.push(text));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        void (window as unknown as { reportViolation: (t: string) => void }).reportViolation(
          `${event.violatedDirective} ${event.blockedURI}`,
        );
      });
    });

    const response = await page.goto(path);
    expect(response?.headers()["content-security-policy"]).toContain("default-src 'self'");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(headline);
    await expect(page.getByText(/Android and iOS apps/)).toBeVisible();

    // No sideways scroll on a phone.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.waitForLoadState("networkidle");
    expect(violations).toEqual([]);

    await page.getByRole("link", { name: "play now" }).first().click();
    await expect(page).toHaveURL(/\/$/);
    await expectPlaying(page);
    expect(violations).toEqual([]);
  });
}

test("the share card of /landing is complete and self-hosted", async ({ page, request }) => {
  await seed(page);
  await page.goto("/landing");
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

test("a review direction stays out of the index and names /landing as canonical", async ({ page }) => {
  await seed(page);
  await page.goto("/landing/b");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/landing$/);
});
