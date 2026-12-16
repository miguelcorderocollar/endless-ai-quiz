import { expect, expectPlaying, offerInstall, seed, test, type SeedQuestion } from "./fixtures";

/**
 * The privacy notice (#118) lists what the web stores. This spec keeps that list
 * honest from both ends: a real session writes nothing outside the list the
 * notice describes, and the notice says what the code does about accounts.
 * Adding a storage key to the web means adding it here, and to the notice.
 */

const BANK: SeedQuestion[] = Array.from({ length: 12 }, (_, i) => ({
  id: `con-${9200 + i}`,
  text: `Privacy question number ${i + 1}?`,
  options: [`Right ${i}`, `Wrong A${i}`, `Wrong B${i}`, `Wrong C${i}`],
  answer: `Right ${i}`,
  explanation: `Explanation ${i}.`,
  source: { kind: "none" as const },
}));

/** Each key with the sentence of the notice that covers it. */
const LOCAL_KEYS = {
  "endless-ai:progress:v1": /your progress/,
  "endless-ai:filter:v1": /categories you picked/,
  "endless-ai:settings:v1": /whether explanations are shown after each answer/,
  "endless-ai:bank-list:v1": /copy of the question list/,
  "endless-ai:install-dismissed:v1": /dismissed the install banner/,
  "endless-ai:elo-explained:v1": /explanation of the Elo rating has been shown/,
  "endless-ai:legacy-account:v1": /account on the website before/,
};
const SESSION_KEYS = { "endless-ai:presented:v1": /current question.s id and a number that sets the order of its options/ };

test("a session stores only what the privacy notice lists, and sets no cookie", async ({ page, context }) => {
  // Ten answers (wrong ones, so they stay out of the done list) put the install
  // banner on offer; a stale auth token makes the web retire a former account, which writes its marker.
  await seed(page, { questions: BANK });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem("seeded-token")) {
      window.sessionStorage.setItem("seeded-token", "1");
      window.localStorage.setItem("__convexAuthJWT_httpsoldconvexcloud", "stale-token");
    }
  });
  await page.goto("/");
  await expectPlaying(page);
  for (let i = 0; i < 10; i++) {
    await page.locator("main ul li button").filter({ hasText: /Wrong A\d/ }).click();
    await expect(page.getByText("not quite", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^next/ }).click();
  }
  await offerInstall(page);
  await page.getByRole("button", { name: "dismiss install prompt" }).click();
  await page.goto("/categories");
  await page.getByRole("button", { name: /^Concepts/ }).click();
  await page.getByRole("button", { name: "play selected" }).click();
  await expectPlaying(page);
  await page.goto("/profile");
  await expect(page.getByText(/10 answered/)).toBeVisible();
  // Changing a setting is what writes it; put it back so the session ends as it began.
  await page.getByRole("switch", { name: /Explanations/ }).click();
  await page.getByRole("switch", { name: /Explanations/ }).click();

  const readKeys = () =>
    page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      // `seeded-token` is this spec's own once-only marker, not the app's.
      session: Object.keys(window.sessionStorage).filter((key) => key !== "seeded-token"),
    }));
  // The profile writes the list copy once the bank has loaded.
  await expect.poll(async () => (await readKeys()).local).toContain("endless-ai:bank-list:v1");

  const keys = await readKeys();
  // Every documented key was really written on this session's paths.
  expect([...keys.local].sort()).toEqual(Object.keys(LOCAL_KEYS).sort());
  expect(keys.session).toEqual(Object.keys(SESSION_KEYS));
  for (const key of keys.local) expect(Object.keys(LOCAL_KEYS), `undocumented localStorage key ${key}`).toContain(key);
  for (const key of keys.session) expect(Object.keys(SESSION_KEYS), `undocumented sessionStorage key ${key}`).toContain(key);
  expect(await context.cookies()).toEqual([]);
  const presented = await page.evaluate(() => JSON.parse(window.sessionStorage.getItem("endless-ai:presented:v1") ?? "{}"));
  expect(Object.keys(presented).sort()).toEqual(["id", "seed"]);

  // Stored progress is the fields the notice names, and nothing else.
  // `streakTracked` only marks that the streak was rebuilt once (#68); it is
  // part of the streak the notice lists.
  const progress = await page.evaluate(() => JSON.parse(window.localStorage.getItem("endless-ai:progress:v1") ?? "{}"));
  expect(Object.keys(progress).sort()).toEqual(
    ["answered", "completed", "correct", "lastPlayed", "rating", "recent", "streak", "streakTracked"],
  );
  expect(Object.keys(progress.recent[0]).sort()).toEqual(["at", "correct", "id"]);

  await page.goto("/privacy");
  const body = page.locator("main");
  for (const sentence of [...Object.values(LOCAL_KEYS), ...Object.values(SESSION_KEYS)]) {
    await expect(body).toContainText(sentence);
  }
});

test("the notice describes the website, the app, and deletion as the code has them", async ({ page }) => {
  await seed(page, { questions: BANK });
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();
  for (const heading of ["The website", "The mobile app", "Retention and deletion"]) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
  const text = page.locator("main");
  await expect(text).toContainText("no accounts and no sign-in");
  await expect(text).toContainText("no requests to our database");
  await expect(text).toContainText("email address and a password");
  await expect(text).toContainText("does not offer account deletion yet");
  // The only contact channel is the repository's issues.
  const links = await page.locator("main a[href^='http']").evaluateAll((a) => a.map((l) => l.getAttribute("href")));
  expect(new Set(links)).toEqual(new Set(["https://github.com/miguelcorderocollar/endless-ai-quiz/issues"]));
});
