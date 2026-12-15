import { QUESTION, expect, expectPlaying, seed, test } from "./fixtures";

/**
 * #91: the verdict is graded on the device and shown at once.
 *
 * The question comes from the keyed `bank.json` row (#105, #67), so a verdict
 * can only appear if the page graded locally from it. The bank is served from a
 * seed so the spec does not depend on `content/questions`, and every other
 * request is recorded.
 */
test.describe("instant grading (#91)", () => {
  test.beforeEach(async ({ page }) => {
    // Serves the keyed bank row for QUESTION as `/bank.json`.
    await seed(page);
  });

  test("click to verdict makes no network request and shows no checking state", async ({ page }) => {
    // HTTP requests and WebSocket traffic (Convex talks over a socket, so a
    // mutation or query would never show up as a request). Recording starts at
    // the click.
    const traffic: string[] = [];
    let recording = false;
    page.on("request", (request) => {
      if (recording) traffic.push(`${request.method()} ${request.url()}`);
    });
    page.on("websocket", (ws) => {
      if (recording) traffic.push(`websocket opened ${ws.url()}`);
      ws.on("framesent", (frame) => {
        if (recording) traffic.push(`websocket frame sent ${String(frame.payload).slice(0, 80)}`);
      });
    });

    const bankLoaded = page.waitForResponse("**/bank.json");
    await page.goto("/");
    await expectPlaying(page);
    await bankLoaded;
    // Let the page's own start-up traffic (route prefetches, chunk loads) finish,
    // so what is recorded below was caused by the click and nothing else.
    await page.waitForLoadState("networkidle");
    // No verdict before a pick.
    await expect(page.getByTestId("verdict")).toHaveCount(0);

    // Record timing and any "Checking answer" text inside the page, so the
    // measurement is the app's, not Playwright's polling interval.
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__sawChecking = false;
      document.addEventListener("click", () => { w.__t0 = performance.now(); }, true);
      new MutationObserver(() => {
        const text = document.body.textContent ?? "";
        if (text.includes("Checking answer")) w.__sawChecking = true;
        if (w.__t1 === undefined && w.__t0 !== undefined && document.querySelector('[data-testid="verdict"]') !== null) {
          w.__t1 = performance.now();
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });

    recording = true;
    await page.locator("main ul li button").filter({ hasText: "Robotics" }).click();
    const verdict = page.getByTestId("verdict");
    await expect(verdict).toHaveText("not quite");
    await expect(page.getByText(QUESTION.explanation)).toBeVisible();
    recording = false;

    expect(traffic).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __sawChecking: boolean }).__sawChecking)).toBe(false);
    await expect(page.getByRole("status")).toHaveCount(0);

    const ms = await page.evaluate(() => {
      const w = window as unknown as { __t0: number; __t1: number };
      return w.__t1 - w.__t0;
    });
    test.info().annotations.push({ type: "click→verdict", description: `${ms.toFixed(1)} ms` });
    console.log(`click→verdict: ${ms.toFixed(1)} ms`);
    // Same task as the click on an idle machine (single-digit ms); this bound
    // only catches a reintroduced wait, not scheduler noise on a loaded one.
    expect(ms).toBeLessThan(150);
  });

  test("a right pick is graded from the keyed row too", async ({ page }) => {
    await page.goto("/");
    await expectPlaying(page);
    await page.locator("main ul li button").filter({ hasText: "Machine learning" }).click();
    await expect(page.getByTestId("verdict")).toHaveText("correct");
  });
});
