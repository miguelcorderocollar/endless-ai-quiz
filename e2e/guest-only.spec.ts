import { expect, expectPlaying, seed, test, type SeedQuestion } from "./fixtures";

/**
 * The web is guest-only (#116, docs/architecture.md section 3, invariant 1):
 * a full session makes no request and opens no socket to Convex. Every request
 * the browser makes is recorded, and the fixture's Convex cut-off does not hide
 * any: an aborted request is still a request, and a routed socket is still seen.
 */

const BANK: SeedQuestion[] = Array.from({ length: 8 }, (_, i) => ({
  id: `con-${9100 + i}`,
  text: `Guest-only question number ${i + 1}?`,
  options: [`Right ${i}`, `Wrong A${i}`, `Wrong B${i}`, `Wrong C${i}`],
  answer: `Right ${i}`,
  explanation: `Explanation ${i}.`,
  source: { kind: "none" as const },
}));

function isConvex(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return false;
  }
  const configured = process.env.NEXT_PUBLIC_CONVEX_URL;
  const configuredHost = configured ? new URL(configured).host : null;
  return (
    /\.convex\.(cloud|site)$/.test(host) ||
    (configuredHost !== null && host === configuredHost)
  );
}

test("a full guest session makes no request or socket to Convex", async ({ page, context }) => {
  await seed(page, { questions: BANK });

  const requests: string[] = [];
  const sockets: string[] = [];
  context.on("request", (request) => requests.push(request.url()));
  page.on("websocket", (socket) => sockets.push(socket.url()));
  // Registered after the fixture's, so it runs first and records before closing.
  await page.routeWebSocket(/.*/, (socket) => {
    sockets.push(socket.url());
    socket.close();
  });

  // The recorder itself works: a deliberate Convex call is caught.
  await page.goto("/privacy");
  await page.evaluate(() => fetch("https://probe.convex.cloud/api/query").catch(() => null));
  await expect.poll(() => requests.filter(isConvex).length).toBe(1);
  requests.length = 0;

  await page.goto("/");
  await expectPlaying(page);
  for (let i = 0; i < 5; i++) {
    await page.locator("main ul li button").filter({ hasText: /Right \d/ }).click();
    await expect(page.getByText("correct", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^next/ }).click();
  }

  await page.goto("/profile");
  await expect(page.getByText("Playing as guest", { exact: true })).toBeVisible();
  await expect(page.getByText(/5 answered/)).toBeVisible();
  await page.goto("/categories");
  await expect(page.getByText("choose a category", { exact: true })).toBeVisible();
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter(isConvex)).toEqual([]);
  expect(sockets.filter(isConvex)).toEqual([]);
  // Nothing on the page offers to sign in any more.
  await page.goto("/profile");
  await expect(page.getByRole("button", { name: /sign in/i })).toHaveCount(0);
});

test("a player who signed in here before is told the account lives in the app, and keeps their progress", async ({
  page,
}) => {
  await seed(page, { answered: 12, done: ["con-9100"], questions: BANK });
  await page.addInitScript(() => {
    window.localStorage.setItem("__convexAuthJWT_httpsoldconvexcloud", "stale-token");
  });
  await page.goto("/profile");
  await expect(page.getByText(/Your account lives in the app now/)).toBeVisible();
  await expect(page.getByText(/12 answered/)).toBeVisible();
  // Nothing was deleted by the upgrade.
  const token = await page.evaluate(() =>
    window.localStorage.getItem("__convexAuthJWT_httpsoldconvexcloud"),
  );
  expect(token).toBe("stale-token");
});

test("a guest who never signed in sees no account note", async ({ page }) => {
  await seed(page, { questions: BANK });
  await page.goto("/profile");
  await expect(page.getByText("Playing as guest", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your account lives in the app now/)).toHaveCount(0);
});

test("/signin is gone", async ({ page }) => {
  await seed(page);
  const response = await page.goto("/signin");
  expect(response?.status()).toBe(404);
});
