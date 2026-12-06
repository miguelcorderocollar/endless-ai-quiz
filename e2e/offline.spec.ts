import { QUESTION, SECOND_QUESTION, expect, expectPlaying, installApp, seed, test } from "./fixtures";

/**
 * The offline half of #17: everything that has to be true with no network.
 *
 * Same rules as the rest of the suite — seeded bank, Convex cut off —
 * except the specs here *also* cut the page's own network via
 * `context.setOffline`, because the failure they exercise only happens
 * when the browser itself cannot reach the server. The one exception is the
 * sync chip, which only needs Convex cut (the page stays online so the chip
 * can prove unsynced answers are visible while playing).
 *
 * The bank is the seeded one (`seed()` serves `DEFAULT_BANK` as `/bank.json`),
 * so nothing here depends on `content/questions`. The single exception is the
 * "worker precaches the bundled bank" spec below, which exists to pin the
 * build's own `/bank.json`.
 */
test.describe("offline", () => {
  test("a first run with no connection plays from the bank the worker cached", async ({
    page,
    context,
  }) => {
    await seed(page);
    await page.goto("/");
    await installApp(page);

    await context.setOffline(true);
    await page.goto("/");

    // Not the skeleton, not the empty-bank frame: a real question, from the
    // bank the worker cached on the one online visit.
    await expectPlaying(page);
    await expect(page.locator("main ul li button")).toHaveCount(4);
    // Answering still works all the way down.
    await page.locator("main ul li button").nth(0).click();
    await expect(page.getByText(/^(correct|not quite)$/)).toBeVisible();

    await context.setOffline(false);
  });

  test("with the network cut, a reload plays from the last cached bank", async ({
    page,
    context,
  }) => {
    // #105: the worker answers `/bank.json` from its last good copy, so a
    // reload with no network still plays, and the bank it serves is the
    // versioned, answer-free file.
    await seed(page);
    await page.goto("/");
    await installApp(page);

    await context.setOffline(true);
    await page.reload();
    await expectPlaying(page);

    const bank = await page.evaluate(async () => {
      const response = await fetch("/bank.json");
      return { ok: response.ok, text: await response.text() };
    });
    expect(bank.ok).toBe(true);
    const parsed = JSON.parse(bank.text);
    expect(parsed.version).toMatch(/^[0-9a-f]{12}$/);
    expect(Date.parse(parsed.generatedAt)).not.toBeNaN();
    expect(bank.text).not.toContain('"answer"');

    await page.reload();
    await expectPlaying(page);
    await page.locator("main ul li button").nth(0).click();
    await expect(page.getByText(/^(correct|not quite)$/)).toBeVisible();

    await context.setOffline(false);
  });

  const brokenDeploys: {
    name: string;
    respond: (good: { questions: unknown[]; count: number }) => {
      status: number;
      contentType: string;
      body: string;
    };
  }[] = [
    {
      name: "an error page",
      respond: () => ({ status: 500, contentType: "text/html", body: "<html>oops</html>" }),
    },
    {
      // Well-formed, newer-looking and non-empty, but cut short: `count` still
      // names the full bank, so the worker must refuse it (#167).
      name: "a truncated bank",
      respond: (good) => ({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...good,
          version: "truncated",
          questions: good.questions.slice(0, 1),
        }),
      }),
    },
  ];

  for (const broken of brokenDeploys) {
    test(`a broken bank deploy (${broken.name}) never replaces the cached one`, async ({
      page,
      context,
    }) => {
      // Online, but `/bank.json` answers with a bad bank. The worker serves its
      // cached copy and refuses to store the bad response, so the next reload
      // still gets a real bank.
      // Two questions, so that cutting the bank to one is really a truncation.
      await seed(page, { questions: [QUESTION, SECOND_QUESTION] });
      await page.goto("/");
      await installApp(page);
      const good = await page.evaluate(async () => (await fetch("/bank.json")).json());

      let hits = 0;
      await context.route("**/bank.json", (route) => {
        hits++;
        return route.fulfill(broken.respond(good));
      });
      await page.reload();

      for (let i = 0; i < 2; i++) {
        const served = await page.evaluate(async () => {
          const response = await fetch("/bank.json");
          return { status: response.status, body: await response.json() };
        });
        expect(served.status).toBe(200);
        expect(served.body.version).toBe(good.version);
      }
      // Each served read triggered a background refresh. The bad response must
      // actually have been delivered, or this test proves nothing: without the
      // route the real bank would be cached and the assertions would still pass.
      await expect.poll(() => hits).toBeGreaterThanOrEqual(2);
      await context.unroute("**/bank.json");

      // And the copy the worker kept is still a playable bank.
      await context.setOffline(true);
      await page.reload();
      await expectPlaying(page);
      await context.setOffline(false);
    });
  }

  test("the profile does not hang on a skeleton without a connection", async ({
    page,
    context,
  }) => {
    await seed(page);
    await page.goto("/");
    await installApp(page);

    await context.setOffline(true);
    await page.goto("/profile");

    // Offline, Convex auth never settles, so the loading frame would park in
    // `aria-busy` forever. The page renders the local-only profile instead.
    await expect(page.getByText("Playing as guest", { exact: true })).toBeVisible();
    await expect(page.getByText("elo rating", { exact: true })).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

    await context.setOffline(false);
  });

  test("the worker precaches the bundled bank the build generates", async ({
    page,
    request,
  }) => {
    // The offline fallback is a contract between three files that never
    // import each other: `next.config.ts` generates `/bank.json`,
    // `public/sw.js` precaches it by name, and `fallback.ts` fetches it.
    // This pins all three ends. It is the one spec that plays the build's own
    // bank instead of the seeded one (`questions: null`); keep it that way.
    const bank = await (await request.get("/bank.json")).json();
    expect(bank.count).toBeGreaterThan(100);
    expect(bank.questions).toHaveLength(bank.count);

    await seed(page, { questions: null });
    await page.goto("/");
    await installApp(page);

    const shell = await page.evaluate(async () => {
      const cache = await caches.open("endless-ai:shell:v4");
      return (await cache.keys()).map((request) => new URL(request.url).pathname);
    });
    expect(shell).toContain("/bank.json");
  });

  test("the masthead says when answers are not reaching the server", async ({
    page,
  }) => {
    await seed(page, {
      outbox: [{ questionId: "con-9001", picked: "Machine learning", account: null, at: 1 }],
    });
    await page.goto("/");
    await expectPlaying(page);

    // The page is online, so "offline" must not show; the parked answer must.
    await expect(page.getByText("1 unsynced", { exact: true })).toBeVisible();
    await expect(page.getByText("offline", { exact: true })).toHaveCount(0);
  });

  test("the masthead says offline when the network is gone", async ({
    page,
    context,
  }) => {
    await seed(page);
    await page.goto("/");
    await expectPlaying(page);

    await context.setOffline(true);
    await expect(page.getByText("offline", { exact: true })).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText("offline", { exact: true })).toHaveCount(0);
  });

  test("a parked answer survives a reload", async ({ page }) => {
    const rows = [
      { questionId: "con-9001", picked: "Machine learning", account: null, at: 1 },
    ];
    await seed(page, { outbox: rows });
    await page.goto("/");
    await expectPlaying(page);
    await expect(page.getByText("1 unsynced", { exact: true })).toBeVisible();

    await page.reload();
    await expectPlaying(page);
    await expect(page.getByText("1 unsynced", { exact: true })).toBeVisible();

    const stored = await page.evaluate(() =>
      window.localStorage.getItem("endless-ai:answer-outbox:v1"),
    );
    expect(JSON.parse(stored ?? "[]")).toHaveLength(1);
  });
});
