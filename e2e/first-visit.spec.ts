import { QUESTION, SECOND_QUESTION, expect, expectPlaying, seed, test } from "./fixtures";

/**
 * The first visit from a shared link (#151): what the link unfurls into, what
 * the first screen says, and the one time Elo is explained. Seeded and
 * offline like every spec here, so the intro is exercised on the degraded path.
 */
const INTRO = "An endless quiz about AI. Four options, no timer, no sign-up.";
const ELO_CAPTION = "Your Elo rating. Everyone starts at 1000; harder questions move it more.";

test.describe("first run", () => {
  test("shows the intro before the first answer and drops it after", async ({ page }) => {
    await seed(page, { questions: [QUESTION, SECOND_QUESTION] });
    await page.goto("/");
    await expectPlaying(page);

    const intro = page.getByTestId("first-run-intro");
    await expect(intro).toContainText(INTRO);
    // The bank size is real, read at build time: a count, not a placeholder.
    await expect(intro).toContainText(/\d[\d,]* questions/);
    // Inline above the question, not a dialog.
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.locator("main ul li button").first().click();
    await expect(page.getByText("not quite", { exact: true }).or(page.getByText("correct", { exact: true }))).toBeVisible();

    await expect(page.getByTestId("first-run-intro")).toHaveCount(0);
  });

  test("explains Elo on the first reveal only", async ({ page }) => {
    await seed(page, { questions: [QUESTION, SECOND_QUESTION] });
    await page.goto("/");
    await expectPlaying(page);
    const options = page.locator("main ul li button");
    await expect(page.getByTestId("elo-explainer")).toHaveCount(0);

    // First answer: wrong on purpose, so the delta is a visible loss.
    const first = (await page.getByRole("heading", { level: 1 }).textContent())?.trim();
    const wrongIndex = first === QUESTION.text ? 0 : 1; // SECOND_QUESTION's answer is option 0
    await options.nth(wrongIndex).click();

    const explainer = page.getByTestId("elo-explainer");
    await expect(explainer).toContainText(ELO_CAPTION);
    await expect(explainer).toContainText(/elo\s*[−+±]\d*/i);

    // Second answer: no caption.
    await page.getByRole("button", { name: /^next/ }).click();
    await expect(page.getByRole("button", { name: /^next/ })).toHaveCount(0);
    await options.nth(0).click();
    await expect(page.getByRole("button", { name: /^next/ })).toBeVisible();
    await expect(page.getByTestId("elo-explainer")).toHaveCount(0);
    await expect(page.getByText(ELO_CAPTION)).toHaveCount(0);

    // And it stays gone across a reload: the flag is stored, not session state.
    await page.reload();
    await expectPlaying(page);
    await page.locator("main ul li button").first().click();
    await expect(page.getByRole("button", { name: /^next/ })).toBeVisible();
    await expect(page.getByTestId("elo-explainer")).toHaveCount(0);
  });

  test("a returning player sees neither", async ({ page }) => {
    await seed(page, { answered: 5 });
    await page.goto("/");
    await expectPlaying(page);
    await expect(page.getByTestId("first-run-intro")).toHaveCount(0);

    await page.locator("main ul li button").first().click();
    await expect(page.getByRole("button", { name: /^next/ })).toBeVisible();
    await expect(page.getByTestId("elo-explainer")).toHaveCount(0);
  });

  test("the loading frame says what this is, visibly", async ({ page }) => {
    await seed(page, { questions: null });
    // No cached draw and a backend that never answers: the loading frame stays
    // on screen, which is exactly the state under test. (A Convex client with
    // no connection parks the query instead of rejecting it.)
    await page.goto("/");

    await expect(page.getByTestId("first-run-intro")).toBeVisible();
    await expect(page.getByTestId("first-run-intro")).toContainText(INTRO);
  });

  test("a returning player never sees the first-run intro, not even for a frame", async ({
    page,
  }) => {
    await seed(page, { answered: 5 });
    await page.addInitScript(() => {
      const w = window as unknown as { __sawIntro?: boolean };
      const look = () => {
        if (document.querySelector('[data-testid="first-run-intro"]')) w.__sawIntro = true;
      };
      new MutationObserver(look).observe(document, { subtree: true, childList: true });
    });
    await page.goto("/");
    await expectPlaying(page);
    expect(await page.evaluate(() => (window as unknown as { __sawIntro?: boolean }).__sawIntro)).toBeFalsy();
  });

  test("a returning player's loading frame says it is loading", async ({ page }) => {
    await seed(page, { questions: null, answered: 5 });
    await page.goto("/");

    // The sr-only copy is always there; the visible one is the `<p>`.
    await expect(page.locator("main p", { hasText: "Loading questions…" })).toBeVisible();
    await expect(page.getByTestId("first-run-intro")).toHaveCount(0);
  });
});

test.describe("link preview and titles", () => {
  test("the home page carries Open Graph and Twitter tags with a 1200x630 PNG", async ({
    request,
  }) => {
    const html = await (await request.get("/")).text();
    const meta = (attr: string, name: string) =>
      html.match(new RegExp(`<meta[^>]*${attr}="${name}"[^>]*content="([^"]*)"`))?.[1] ??
      html.match(new RegExp(`<meta[^>]*content="([^"]*)"[^>]*${attr}="${name}"`))?.[1];

    expect(meta("property", "og:title")).toBeTruthy();
    expect(meta("property", "og:description")).toBeTruthy();
    expect(meta("name", "twitter:card")).toBe("summary_large_image");
    const image = meta("property", "og:image");
    expect(image).toMatch(/^https?:\/\//);
    expect(meta("name", "twitter:image")).toMatch(/^https?:\/\//);

    // The tag's host is the deployment's own origin; fetch the same file here.
    const path = new URL(image!).pathname + new URL(image!).search;
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("image/png");
    const png = await response.body();
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });

  test("every route has its own title", async ({ page }) => {
    await seed(page);
    const titles = new Map<string, string>();
    for (const route of ["/", "/categories", "/profile", "/privacy", "/landing"]) {
      await page.goto(route);
      titles.set(route, await page.title());
    }
    expect(new Set(titles.values()).size).toBe(titles.size);
    for (const title of titles.values()) expect(title).toContain("Endless AI");
  });

  test("no production script tells a player to run a command", async ({ request, baseURL }) => {
    const html = await (await request.get("/")).text();
    const scripts = [...new Set([...html.matchAll(/\/_next\/static\/[^"')\s]+\.js/g)].map((m) => m[0]))];
    expect(scripts.length).toBeGreaterThan(0);
    for (const src of scripts) {
      const body = await (await request.get(new URL(src, baseURL).toString())).text();
      expect(body, src).not.toMatch(/npx (convex|tsx)|npm run/);
    }
  });
});
