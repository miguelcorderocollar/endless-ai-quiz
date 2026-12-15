import { expect, expectPlaying, seed, test, type SeedQuestion } from "./fixtures";

/**
 * The security headers (#71, `src/lib/deploy/securityHeaders.ts`) are on every
 * response, and the app still works under them: a full session, with the
 * service worker registered and the bank fetched, raises no CSP violation. The
 * second half is the one that matters; a header that breaks the app is worse
 * than none.
 */

const BANK: SeedQuestion[] = Array.from({ length: 4 }, (_, i) => ({
  id: `con-${9300 + i}`,
  text: `Security headers question number ${i + 1}?`,
  options: [`Right ${i}`, `Wrong A${i}`, `Wrong B${i}`, `Wrong C${i}`],
  answer: `Right ${i}`,
  explanation: `Explanation ${i}.`,
  source: { kind: "wikipedia" as const, title: "Machine learning", label: "Wikipedia" },
}));

test.describe("response headers", () => {
  for (const path of ["/", "/profile", "/privacy", "/sw.js", "/manifest.webmanifest", "/bank.json", "/icon.svg"]) {
    test(`${path} carries the security headers`, async ({ request }) => {
      const response = await request.get(path);
      expect(response.ok()).toBe(true);
      const headers = response.headers();
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(headers["permissions-policy"]).toContain("camera=()");
      expect(headers["x-frame-options"]).toBe("DENY");
      const csp = headers["content-security-policy"] ?? "";
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("default-src 'self'");
      expect(csp).not.toContain("unsafe-eval");
      expect(csp).not.toMatch(/convex/i);
    });
  }
});

test("a full session under the policy raises no CSP violation", async ({ page }) => {
  await seed(page, { questions: BANK });
  const violations: string[] = [];
  await page.exposeFunction("reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      void (window as unknown as { reportViolation: (t: string) => void }).reportViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  });
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) consoleErrors.push(message.text());
  });

  // The recorder works: an eval, which the policy forbids, is caught. (Run later,
  // from a timer: code that Playwright evaluates is exempt from the policy.)
  await page.goto("/privacy");
  await page.evaluate(() => {
    setTimeout(() => {
      const probe = document.createElement("script");
      probe.textContent = "try { eval('1'); } catch {}";
      document.head.append(probe);
    }, 0);
  });
  await expect.poll(() => violations.length).toBe(1);
  expect(violations[0]).toContain("script-src");
  violations.length = 0;
  consoleErrors.length = 0;

  await page.goto("/");
  await expectPlaying(page);
  // The service worker registers and takes over, as it does for a player.
  await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
  for (let i = 0; i < 3; i++) {
    await page.locator("main ul li button").filter({ hasText: /Right \d/ }).click();
    await expect(page.getByText("correct", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^next/ }).click();
  }
  await page.goto("/profile");
  await expect(page.getByText(/3 answered/)).toBeVisible();
  await page.goto("/categories");
  await expect(page.getByText("choose a category", { exact: true })).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(violations).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
