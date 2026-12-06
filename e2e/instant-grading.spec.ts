import { encodeQuestion } from "../src/lib/questions/bankCodec";
import { QUESTION, expect, expectPlaying, seed, test } from "./fixtures";

/**
 * #91: the verdict is graded on the device and shown at once.
 *
 * The draw cache here holds an answer-free row, which is what the Convex draw
 * delivers (`answer: ""`). The only place its answer lives is the keyed
 * `bank.json` row, so a verdict can only appear if the page graded locally from
 * it. The bank is served from a route so the spec does not depend on
 * `content/questions`, and every other request is recorded.
 */
const FULL = {
  ...QUESTION,
  category: "concepts" as const,
  tags: [],
  difficulty: 3,
  answerAliases: [],
  status: "published" as const,
  addedAt: "2026-01-01",
  source: { kind: "none" as const },
};
const BANK = {
  version: "e2e",
  generatedAt: "2026-01-01T00:00:00.000Z",
  count: 1,
  questions: [encodeQuestion({ ...FULL, source: { kind: "none" } })],
};
// What the Convex draw delivers: no answer, no explanation.
const ANSWER_FREE = { ...FULL, answer: "", explanation: "" };

test.describe("instant grading (#91)", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page, { questions: null });
    await page.addInitScript((row) => {
      window.localStorage.setItem(
        "endless-ai:draw-cache:v1:all",
        JSON.stringify({ questions: [row], at: Date.now() }),
      );
    }, ANSWER_FREE);
    await page.route("**/bank.json", (route) =>
      route.fulfill({ json: BANK, headers: { "cache-control": "no-store" } }),
    );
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
    // The verdict must not need the answer in the draw.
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
