import {
  type SeedQuestion,
  QUESTION,
  SECOND_QUESTION,
  UNSOURCED_QUESTION,
  expect,
  expectPlaying,
  seed,
  test,
} from "./fixtures";

/**
 * The quiz loop, which `AGENTS.md` calls the whole product: no timer,
 * immediate feedback, Learn when a source exists. Everything here is cheap to
 * assert and expensive to break silently.
 */
test.describe("quiz loop", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
  });

  test("answers a question and reveals the verdict immediately", async ({ page }) => {
    await page.goto("/");
    await expectPlaying(page);

    const options = page.locator("main ul li button");
    await expect(options).toHaveCount(4);
    // Nothing is revealed before a pick.
    await expect(page.getByRole("button", { name: /^next/ })).toHaveCount(0);

    // Options are shuffled per presentation (#54), so a wrong pick is named by
    // its text, never by its slot.
    await options.filter({ hasText: "Robotics" }).click();

    await expect(page.getByText("not quite", { exact: true })).toBeVisible();
    await expect(page.getByText(QUESTION.explanation)).toBeVisible();
    // The bank snapshot is preserved; options stay put for the reveal.
    await expect(options).toHaveCount(4);
    // No timer anywhere in the reveal.
    await expect(page.locator("main")).not.toContainText(/\d+:\d\d/);
  });

  test("marks the correct answer when the pick is right", async ({ page }) => {
    await page.goto("/");
    await expectPlaying(page);

    await page.locator("main ul li button").filter({ hasText: "Machine learning" }).click();

    await expect(page.getByText("correct", { exact: true })).toBeVisible();
  });

  test("Learn links to the source", async ({ page }) => {
    await page.goto("/");
    await page.locator("main ul li button").nth(0).click();

    await expect(page.getByRole("link", { name: /learn/ })).toHaveAttribute(
      "href",
      "https://en.wikipedia.org/wiki/Machine_learning",
    );
  });

  test("Learn stays hidden when the question has no source", async ({ page }) => {
    await seed(page, { questions: [UNSOURCED_QUESTION] });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: UNSOURCED_QUESTION.text })).toBeVisible();

    await page.locator("main ul li button").nth(3).click();

    // The explanation still teaches, so the reveal is not empty without Learn.
    await expect(page.getByText(UNSOURCED_QUESTION.explanation)).toBeVisible();
    await expect(page.getByRole("link", { name: /learn/ })).toHaveCount(0);
  });

  test("advances with Enter and answers with a letter key", async ({ page }) => {
    await seed(page, { questions: [QUESTION, SECOND_QUESTION] });
    await page.goto("/");
    await expectPlaying(page);

    const heading = page.getByRole("heading", { level: 1 });
    // The opening question is drawn at random from the seeded bank, so this
    // reads which one it got instead of assuming.
    const first = (await heading.textContent())?.trim();
    const second = first === QUESTION.text ? SECOND_QUESTION.text : QUESTION.text;

    // Click once before using the keyboard. Options are painted from a layout
    // effect, but the keydown listener is a plain effect, so there is a frame
    // where the quiz looks ready and is not listening yet. The click proves
    // hydration, which is the only thing the key specs actually depend on.
    await page.locator("main ul li button").nth(0).click();
    await expect(page.getByRole("button", { name: /^next/ })).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(heading).toHaveText(second);
    await expect(page.locator("main ul li button")).toHaveCount(4);

    // A letter key answers the question that is actually on screen, whichever
    // of the two it turned out to be.
    await page.keyboard.press("a");
    await expect(page.getByText(/^(correct|not quite)$/)).toBeVisible();
  });

  test("opens the source with ?", async ({ page }) => {
    await page.goto("/");
    await page.locator("main ul li button").nth(0).click();

    const popup = page.waitForEvent("popup");
    await page.keyboard.press("?");

    expect((await popup).url()).toContain("wikipedia.org/wiki/Machine_learning");
  });

  test("a spent bank offline ends the run instead of hanging", async ({ page, context }) => {
    await seed(page);
    await page.goto("/");
    await page.locator("main ul li button").filter({ hasText: "Robotics" }).click();
    await expect(page.getByText("not quite", { exact: true })).toBeVisible();

    // The single seeded question is used up and there is nowhere else to draw
    // from, online or off (#67), so the run has to end here rather than sit on
    // a question that is never coming.
    await context.setOffline(true);
    await page.getByRole("button", { name: /^next/ }).click();

    await expect(page.getByText("bank complete", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /done list/ })).toBeVisible();

    await context.setOffline(false);
  });
});

/**
 * Option order (#54). The seeded bank stores the options in a fixed order, so
 * anything these specs see on screen is the shuffle's doing. They read the
 * displayed order from the page instead of assuming one: the order is random
 * per presentation, and a spec that guessed it would be a coin flip.
 */
test.describe("option order", () => {
  const shownOptions = (page: import("@playwright/test").Page) =>
    page.locator("main ul li button > span").allTextContents();

  test("shows the stored options as a permutation, lettered A-D top to bottom", async ({ page }) => {
    await seed(page);
    await page.goto("/");
    await expectPlaying(page);

    expect([...(await shownOptions(page))].sort()).toEqual([...QUESTION.options].sort());
    await expect(page.locator("main ul li button kbd")).toHaveText(["A", "B", "C", "D"]);
  });

  test("reloading mid-question keeps the same order", async ({ page }) => {
    await seed(page);
    await page.goto("/");
    await expectPlaying(page);
    const before = await shownOptions(page);

    await page.reload();
    await expectPlaying(page);
    expect(await shownOptions(page)).toEqual(before);
  });

  test("the order is stable through the reveal", async ({ page }) => {
    await seed(page);
    await page.goto("/");
    await expectPlaying(page);
    const before = await shownOptions(page);

    await page.locator("main ul li button").nth(1).click();
    await expect(page.getByText(/^(correct|not quite)$/)).toBeVisible();
    expect(await shownOptions(page)).toEqual(before);
  });

  test("a new session shows the question in a different order", async ({ context }) => {
    // Each tab has its own sessionStorage, so each is a new presentation. Twelve
    // tabs over 24 orderings: all landing on one order is a bug, not luck.
    const orders = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const page = await context.newPage();
      await seed(page);
      await page.goto("/");
      await expectPlaying(page);
      orders.add((await shownOptions(page)).join("|"));
      await page.close();
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  for (const [key, slot] of [
    ["1", 0], ["2", 1], ["3", 2], ["4", 3],
    ["a", 0], ["b", 1], ["c", 2], ["d", 3],
  ] as const) {
    test(`key ${key} answers the option shown in slot ${slot + 1}`, async ({ page }) => {
      await seed(page);
      await page.goto("/");
      await expectPlaying(page);
      const shown = await shownOptions(page);

      // The listener is a plain effect that mounts a frame after the options
      // paint; poll the key until it lands rather than guess at that frame.
      await expect(async () => {
        await page.keyboard.press(key);
        await expect(page.getByText(/^(correct|not quite)$/)).toBeVisible({ timeout: 250 });
      }).toPass();

      // Grading is by text: the verdict follows the option in that slot.
      const verdict = shown[slot] === QUESTION.answer ? "correct" : "not quite";
      await expect(page.getByText(verdict, { exact: true })).toBeVisible();
    });
  }
});

/**
 * Draw correctness (#67). The web plays from the local bank minus the done list:
 * a guest is never asked again what they already answered right, and storage
 * that is corrupt or out of date never stops the page playing.
 */
test.describe("draw correctness", () => {
  /** `count` questions whose right answer is always the option "Right <n>". */
  const bankOf = (count: number): SeedQuestion[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `con-${1000 + i}`,
      text: `Seeded question number ${i}, which option is right?`,
      options: [`Wrong ${i}`, `Right ${i}`, `Other ${i}`, `Another ${i}`],
      answer: `Right ${i}`,
      explanation: `Question ${i} is answered by the option that says Right ${i}.`,
      source: { kind: "none" },
    }));
  const numberOf = (text: string) => Number(/number (\d+),/.exec(text)![1]);

  test("a guest never sees a question already answered right, over 30 answers", async ({ page }) => {
    const bank = bankOf(45);
    const done = bank.slice(0, 10).map((q) => q.id);
    await seed(page, { questions: bank, done, answered: 10 });
    await page.goto("/");
    await expectPlaying(page);

    test.setTimeout(60_000);
    const heading = page.getByRole("heading", { level: 1 });
    const options = page.locator("main ul li button > span");
    const shown: number[] = [];
    for (let i = 0; i < 30; i++) {
      const n = numberOf((await heading.textContent()) ?? "");
      shown.push(n);
      if (i === 0) {
        // Click once first: the key listener mounts a frame after the options
        // paint, and the click proves hydration (see the key specs above).
        await page.locator("main ul li button").filter({ hasText: `Right ${n}` }).click();
      } else {
        // Keys, not clicks: a click waits out the entrance animation on every
        // question, which is most of a 30-answer run. The order is shuffled
        // (#54), so the right slot is read from the page.
        const slot = (await options.allTextContents()).indexOf(`Right ${n}`);
        await page.keyboard.press(String(slot + 1));
      }
      await expect(page.getByText("correct", { exact: true })).toBeVisible();
      if (i < 29) {
        await page.keyboard.press("Enter");
        await expect(heading).not.toHaveText(bank[n]!.text);
      }
    }

    expect(new Set(shown).size).toBe(30);
    // Ten were already done before the run started: none of them came back.
    expect(shown.filter((n) => n < 10)).toEqual([]);
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem("endless-ai:progress:v1") ?? "{}").completed as string[],
    );
    expect(stored).toHaveLength(40);
  });

  test("the run ends as complete once only done questions are left", async ({ page }) => {
    const bank = bankOf(4);
    await seed(page, { questions: bank, done: [bank[0]!.id] });
    await page.goto("/");
    await expectPlaying(page);

    const heading = page.getByRole("heading", { level: 1 });
    const seen = new Set<number>();
    for (let i = 0; i < 3; i++) {
      const n = numberOf((await heading.textContent()) ?? "");
      seen.add(n);
      await page.locator("main ul li button").filter({ hasText: `Right ${n}` }).click();
      await page.getByRole("button", { name: /^next/ }).click();
    }
    expect([...seen].sort()).toEqual([1, 2, 3]);
    await expect(page.getByText("bank complete", { exact: true })).toBeVisible();
  });

  test("a bank whose only unfinished question has an undecodable answer ends as complete, not a skeleton (#194)", async ({ page }) => {
    // Everything else is done and the last row's key matches no option, so the
    // draw skips it. The page must say "bank complete", not wait on a question.
    const bank = bankOf(4);
    await seed(page, {
      questions: bank,
      done: bank.slice(0, 3).map((q) => q.id),
      brokenKeys: [bank[3]!.id],
    });
    await page.goto("/");
    await expect(page.getByText("bank complete", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /done list/ })).toBeVisible();
  });

  test("corrupt progress, a stale draw cache and a dead filter do not stop the page playing", async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("endless-ai:progress:v1", '{"completed":"oops","rating":"high","recent":7}');
      window.localStorage.setItem("endless-ai:draw-cache:v1:all", "{{ corrupt");
      window.localStorage.setItem("endless-ai:filter:v1", '["tech","removed-category"]');
      window.localStorage.setItem("endless-ai:bank-list:v1", '{"questions":[{"id":1}]}');
    });
    await page.goto("/");
    await expectPlaying(page);
    await expect(page.getByRole("heading", { name: QUESTION.text })).toBeVisible();

    await page.locator("main ul li button").filter({ hasText: "Machine learning" }).click();
    await expect(page.getByText("correct", { exact: true })).toBeVisible();
    // The retired draw cache was cleaned up rather than kept around.
    expect(
      await page.evaluate(() => window.localStorage.getItem("endless-ai:draw-cache:v1:all")),
    ).toBeNull();
  });

  test("a corrupt profile list cache does not crash the profile", async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("endless-ai:bank-list:v1", '{"questions":[{"id":1},"x"]}');
      window.localStorage.setItem("endless-ai:counts:v1", '{"counts":[{"category":"nope","count":"x"}]}');
    });
    await page.goto("/profile");
    await expect(page.getByText("elo rating", { exact: true })).toBeVisible();
  });
});
