import { type SeedQuestion, expect, expectPlaying, installApp, seed, test } from "./fixtures";

/**
 * #55, web half: offline play must not run dry after a page or a cache's worth
 * of questions. Since #67 the web draws from the whole versioned local bank, so
 * this pins that: one online visit, then the network is gone for the whole run.
 *
 * The bank is seeded (200 generated questions), so nothing depends on
 * `content/questions`. The device half (APK, airplane mode) lives in #106.
 */
const BANK_SIZE = 200;

const BANK: SeedQuestion[] = Array.from({ length: BANK_SIZE }, (_, i) => {
  const n = String(i + 1).padStart(4, "0");
  return {
    id: `run-${n}`,
    text: `Offline run question ${n}: which option is the right one?`,
    options: [`wrong a ${n}`, `wrong b ${n}`, `wrong c ${n}`, `right ${n}`],
    answer: `right ${n}`,
    explanation: `Question ${n} exists so an offline run has enough to play through.`,
  };
});

test.describe("offline run length (#55)", () => {
  test("plays 150 answers with the network cut from the first load, then the whole bank", async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await seed(page, { questions: BANK });
    await page.goto("/");
    await installApp(page);

    // From here on the browser has no network at all, not even for the reload.
    await context.setOffline(true);
    await page.goto("/");
    await expectPlaying(page);

    const heading = page.getByRole("heading", { level: 1 });
    const seen = new Set<string>();

    for (let i = 0; i < BANK_SIZE; i++) {
      if (i === 75) {
        // A cold reload mid-run: the done list persists, so no question the
        // player already got right comes back, and play carries on.
        await page.reload();
        await expectPlaying(page);
      }
      const text = (await heading.textContent()) ?? "";
      expect(seen.has(text), `question ${i + 1} repeated: ${text}`).toBe(false);
      seen.add(text);

      const n = /question (\d{4})/.exec(text)?.[1];
      expect(n, `unexpected heading: ${text}`).toBeTruthy();
      await page
        .locator("main ul li button")
        .filter({ hasText: `right ${n}` })
        .click();
      await expect(page.getByText("correct", { exact: true })).toBeVisible();

      if (i === BANK_SIZE - 1) break;
      await page.keyboard.press("Enter");
      // The next question is on screen (and it is a different one).
      await expect(heading).not.toHaveText(text);
      await expectPlaying(page);
    }

    expect(seen.size).toBe(BANK_SIZE);

    // Past 60, past any draw page, and still no dead end until the bank is
    // genuinely done: after the last one, the named "bank complete" frame.
    await page.keyboard.press("Enter");
    await expect(page.getByText("bank complete", { exact: true })).toBeVisible();

    await context.setOffline(false);
  });

  test("offline with no bank ever cached shows the nothing-saved frame, not a dead end", async ({
    page,
    context,
  }) => {
    // The shell installs, but every `/bank.json` request fails, so the worker
    // never holds a bank. Then the connection goes: the player must be told the
    // app is fine and what to do, not left on a skeleton or an error.
    await seed(page, { questions: null });
    await context.route("**/bank.json", (route) => route.abort("failed"));
    await page.goto("/");
    await installApp(page);

    await context.setOffline(true);
    await page.reload();

    await expect(page.getByRole("heading", { name: "Nothing saved here yet" })).toBeVisible();
    await expect(page.getByText("no connection", { exact: true })).toBeVisible();
    await expect(page.locator("main ul li button")).toHaveCount(0);

    await context.setOffline(false);
  });
});
