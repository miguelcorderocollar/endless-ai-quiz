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
  // What the app's own CSP (#71, `connect-src 'self'`) refused. Under that policy
  // the browser blocks a Convex call before it becomes a request or a socket, so
  // the two lists above can no longer see one: a blocked call is a violation.
  const blocked: string[] = [];
  const consoleCsp: string[] = [];
  context.on("request", (request) => requests.push(request.url()));
  page.on("websocket", (socket) => sockets.push(socket.url()));
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) consoleCsp.push(message.text());
  });
  await page.exposeFunction("recordViolation", (directive: string, blockedUri: string) =>
    blocked.push(`${directive} ${blockedUri}`),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      void (window as unknown as { recordViolation: (d: string, u: string) => void }).recordViolation(
        event.violatedDirective,
        event.blockedURI,
      );
    });
  });
  // Registered after the fixture's, so it runs first and records before closing.
  await page.routeWebSocket(/.*/, (socket) => {
    sockets.push(socket.url());
    socket.close();
  });
  const convexAttempts = () => [
    ...requests.filter(isConvex),
    ...sockets.filter(isConvex),
    ...blocked.filter((entry) => /convex/i.test(entry)),
    ...consoleCsp.filter((entry) => /convex/i.test(entry)),
  ];

  // The recorder itself works, on an app page and under the app's own policy: a
  // deliberate fetch and a deliberate socket to a Convex host are both caught.
  await page.goto("/privacy");
  await page.evaluate(() => {
    // From a timer: code that Playwright evaluates is exempt from the policy.
    setTimeout(() => {
      void fetch("https://probe.convex.cloud/api/query").catch(() => null);
      try {
        new WebSocket("wss://probe.convex.cloud/api/sync");
      } catch {
        // A socket the policy refuses may throw; the violation is what counts.
      }
    }, 0);
  });
  await expect.poll(() => convexAttempts().length).toBeGreaterThanOrEqual(2);
  // The fetch is refused by `connect-src`: a violation naming the Convex host.
  expect(blocked).toContainEqual(expect.stringMatching(/^connect-src https:\/\/probe\.convex\.cloud/));
  // The socket is caught either way: Playwright's socket route reports it, or
  // the policy refuses it and reports a violation. Both count as a caught call.
  expect(
    sockets.some(isConvex) || blocked.some((entry) => /wss:\/\/probe\.convex\.cloud/.test(entry)),
  ).toBe(true);
  requests.length = 0;
  sockets.length = 0;
  blocked.length = 0;
  consoleCsp.length = 0;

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
  expect(blocked.filter((entry) => /convex/i.test(entry))).toEqual([]);
  expect(consoleCsp.filter((entry) => /convex/i.test(entry))).toEqual([]);
  expect(convexAttempts()).toEqual([]);
  // Nothing on the page offers to sign in any more.
  await page.goto("/profile");
  await expect(page.getByRole("button", { name: /sign in/i })).toHaveCount(0);
});

test("a player who signed in here before is told the account lives in the app, keeps progress, and loses the dead token", async ({
  page,
}) => {
  await seed(page, { answered: 12, done: ["con-9100"], questions: BANK });
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem("seeded-token")) {
      window.sessionStorage.setItem("seeded-token", "1");
      window.localStorage.setItem("__convexAuthJWT_httpsoldconvexcloud", "stale-token");
    }
  });
  await page.goto("/profile");
  await expect(page.getByText(/Your account lives in the app now/)).toBeVisible();
  await expect(page.getByText(/12 answered/)).toBeVisible();
  // A reload still shows the note, from the marker alone.
  await page.reload();
  await expect(page.getByText(/Your account lives in the app now/)).toBeVisible();
  // The dead credential is gone, the marker keeps the note, progress is kept.
  const stored = await page.evaluate(() => ({
    token: window.localStorage.getItem("__convexAuthJWT_httpsoldconvexcloud"),
    marker: window.localStorage.getItem("endless-ai:legacy-account:v1"),
  }));
  expect(stored).toEqual({ token: null, marker: "1" });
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
