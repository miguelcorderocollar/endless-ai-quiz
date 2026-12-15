import type { Page } from "@playwright/test";

import {
  expect,
  expectPlaying,
  installApp,
  offerInstall,
  seed,
  test,
} from "./fixtures";

/** `exact`, because the dismiss button's label also contains "install". */
const installButton = (page: Page) =>
  page.getByRole("button", { name: "install", exact: true });

/**
 * The PWA build: install, offline, and the service worker that makes both work.
 *
 * These run against a production build on purpose. The worker is registered
 * only when `NODE_ENV === "production"` and the chunks it caches are
 * content-hashed, so none of this is observable on a dev server.
 */
test.describe("pwa", () => {
  test("serves a manifest that installs to the home screen", async ({ page, request }) => {
    const manifest = await (await request.get("/manifest.webmanifest")).json();

    expect(manifest.display).toBe("standalone");
    expect(manifest.id).toBe("/");
    expect(manifest.start_url).toBe("/");
    expect(manifest.name).toBe("Endless AI");
    expect(manifest.icons.map((i: { purpose?: string }) => i.purpose)).toContain("maskable");
    // Long-press shortcuts have to be routes that work offline, so the worker
    // precaches them. If one of these ever leaves that list, this fails.
    expect(manifest.shortcuts.map((s: { url: string }) => s.url).sort()).toEqual([
      "/categories",
      "/profile",
    ]);

    await page.goto("/");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
    // Next emits only the standard spelling for `appleWebApp.capable` (see the
    // comment in src/app/layout.tsx); iOS also wants Apple's. Both, or an
    // install on an iPhone behaves differently from the one we can test.
    await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute(
      "content",
      "yes",
    );
    await expect(
      page.locator('meta[name="apple-mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute(
      "content",
      "black-translucent",
    );
  });

  test("describes itself for Android's install sheet", async ({ request }) => {
    const manifest = await (await request.get("/manifest.webmanifest")).json();

    expect(manifest.display_override).toEqual(["standalone", "minimal-ui"]);
    // An explicit `any` icon set, apart from the maskable one (the two must
    // not share an entry, or the launcher crops the plain icon).
    const icons = manifest.icons as { src: string; purpose?: string }[];
    expect(icons.filter((i) => i.purpose === "any").map((i) => i.src)).toEqual([
      "/icons/icon-192.png",
      "/icons/icon-512.png",
    ]);
    expect(icons.filter((i) => i.purpose === "maskable")).toHaveLength(1);

    // Both form factors, every file served, sized as declared.
    const shots = manifest.screenshots as { src: string; sizes: string; form_factor: string }[];
    expect(new Set(shots.map((shot) => shot.form_factor))).toEqual(new Set(["narrow", "wide"]));
    for (const shot of shots) {
      const response = await request.get(shot.src);
      expect(response.status(), shot.src).toBe(200);
      expect(response.headers()["content-type"]).toBe("image/webp");
      // Lossy WebP: 14-bit little-endian width and height after the VP8 frame tag.
      const webp = await response.body();
      expect(webp.toString("ascii", 8, 15), shot.src).toBe("WEBPVP8");
      const size = `${webp.readUInt16LE(26) & 0x3fff}x${webp.readUInt16LE(28) & 0x3fff}`;
      expect(size, shot.src).toBe(shot.sizes);
    }
  });

  test("has one apple-touch-icon, and it is a real file", async ({ page, request }) => {
    await page.goto("/");
    const hrefs = await page
      .locator('link[rel="apple-touch-icon"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));

    expect(hrefs).toEqual(["/icons/apple-touch-icon.png"]);
    expect((await request.get(hrefs[0]!)).status()).toBe(200);
  });

  test("registers a service worker that takes control and precaches the shell", async ({ page }) => {
    await seed(page);
    await page.goto("/");

    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    // The warm-up pass runs inside `activate`, so the worker is still
    // "activating" for a moment after `ready` resolves.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return registration?.active?.state ?? null;
        }),
      )
      .toBe("activated");

    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const names = await caches.keys();
      const shell = await caches.open("endless-ai:shell:v6");
      const assets = await caches.open("endless-ai:assets:v6");
      return {
        active: registration?.active?.state ?? null,
        names: names.sort(),
        shell: (await shell.keys()).map((r) => new URL(r.url).pathname).sort(),
        assets: (await assets.keys()).length,
      };
    });

    expect(state.active).toBe("activated");
    expect(state.names).toEqual(["endless-ai:assets:v6", "endless-ai:shell:v6"]);
    expect(state.shell).toEqual(
      expect.arrayContaining(["/", "/categories", "/profile", "/manifest.webmanifest"]),
    );
    // The chunks the precached HTML references. Without this pass the app boots
    // offline to a blank page: the HTML is cached but the scripts never were.
    expect(state.assets).toBeGreaterThan(5);
  });

  test("keeps one shell entry per route, whatever the query string", async ({ page }) => {
    await seed(page);
    await page.goto("/?utm_source=e2e&fbclid=1");
    await installApp(page);
    await page.goto("/categories?ref=e2e");
    await page.goto("/?utm_source=again");

    const keys = await page.evaluate(async () => {
      const shell = await caches.open("endless-ai:shell:v6");
      return (await shell.keys()).map((r) => new URL(r.url).pathname + new URL(r.url).search);
    });

    expect(keys.filter((key) => key.includes("?"))).toEqual([]);
    expect(keys.filter((key) => key === "/")).toHaveLength(1);
    expect(keys).toContain("/categories");
  });

  test("caches build output, icons and the shell, and no other file type", async ({ page }) => {
    await seed(page);
    await page.goto("/");
    await installApp(page);

    const cached = await page.evaluate(async () => {
      const out: Record<string, string[]> = {};
      for (const name of await caches.keys()) {
        out[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
      }
      return out;
    });

    for (const path of cached["endless-ai:assets:v6"] ?? []) {
      expect(path.startsWith("/_next/static/") || path.startsWith("/icons/"), path).toBe(true);
    }
    // The shell cache is the routes, the manifest and the bank: the one `.json` it may hold.
    expect((cached["endless-ai:shell:v6"] ?? []).filter((p) => /\.(json|txt)$/.test(p))).toEqual([
      "/bank.json",
    ]);
  });

  test("checks for a new worker when the tab comes back into view", async ({ page }) => {
    await seed(page);
    await page.addInitScript(() => {
      const w = window as unknown as { __updateChecks: number };
      w.__updateChecks = 0;
      const update = ServiceWorkerRegistration.prototype.update;
      ServiceWorkerRegistration.prototype.update = function () {
        w.__updateChecks += 1;
        return update.call(this);
      };
    });
    await page.goto("/");
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const checks = () =>
      page.evaluate(() => (window as unknown as { __updateChecks: number }).__updateChecks);
    const before = await checks();

    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

    await expect.poll(checks).toBeGreaterThan(before);
  });

  test("plays offline from a cold boot", async ({ page, context }) => {
    await seed(page);
    await page.goto("/");
    // Control is not the same as installed: wait for the chunks to be cached,
    // or cutting the network hands back a document whose scripts never were.
    await installApp(page);

    await context.setOffline(true);
    await page.goto("/");

    // Not the skeleton, not the empty-bank frame: the seeded question, drawn
    // from the bank the worker cached.
    await expectPlaying(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Answering still works with no network at all.
    await page.locator("main ul li button").filter({ hasText: "Robotics" }).click();
    await expect(page.getByText("not quite", { exact: true })).toBeVisible();

    await context.setOffline(false);
  });

  test("navigates to other routes while offline", async ({ page, context }) => {
    await seed(page);
    await page.goto("/");
    // Control is not the same as installed: wait for the chunks to be cached,
    // or cutting the network hands back a document whose scripts never were.
    await installApp(page);

    await context.setOffline(true);

    await page.goto("/categories");
    await expect(page.getByRole("heading", { name: /everything/i })).toBeVisible();

    await page.goto("/profile");
    // Not the header name: offline, Convex auth never settles, so the profile
    // parks on its skeleton forever. The sections below it render regardless,
    // which is what proves the route booted.
    await expect(page.getByText("elo rating", { exact: true })).toBeVisible();
    await expect(page.getByText("app", { exact: true })).toBeVisible();

    await context.setOffline(false);
  });

  test("never caches Convex, so a live question can never be served stale", async ({
    page,
    context,
  }) => {
    await seed(page);
    await page.goto("/");
    // Control is not the same as installed: wait for the chunks to be cached,
    // or cutting the network hands back a document whose scripts never were.
    await installApp(page);

    await context.setOffline(true);

    // A request the worker must not answer. Served from the network handler it
    // fails; cached, it would return a stale question set.
    const result = await page.evaluate(async () => {
      try {
        const response = await fetch(`${location.origin}/api/convex-probe`);
        return response.status;
      } catch {
        return "network-error";
      }
    });

    expect(result).toBe("network-error");

    await context.setOffline(false);
  });
});

test.describe("install prompt", () => {
  test("stays quiet until the player has some history", async ({ page }) => {
    await seed(page, { answered: 9 });
    await page.goto("/");
    await expectPlaying(page);
    await expect(page.getByRole("button", { name: "dismiss install prompt" })).toHaveCount(0);
  });

  test("appears after ten answers and hands off to the browser", async ({ page }) => {
    await seed(page, { answered: 10 });
    await page.goto("/");
    await expectPlaying(page);

    // Chromium fires a real `beforeinstallprompt` on localhost, so the button
    // may already be there. Dispatching our own event makes the click and its
    // assertion deterministic either way.
    await offerInstall(page);

    const install = page.getByRole("button", { name: "install", exact: true });
    await expect(install).toBeVisible();
    await install.click();

    expect(await page.evaluate(() => window.__installPromptShown)).toBe(true);
    // Accepted, so the app is installed and there is nothing left to offer.
    await expect(install).toHaveCount(0);
    await expect(page.getByRole("button", { name: "dismiss install prompt" })).toHaveCount(0);
  });

  test("a refusal is remembered", async ({ page }) => {
    await seed(page, { answered: 10 });
    await page.goto("/");
    await expectPlaying(page);
    await offerInstall(page);

    await page.getByRole("button", { name: "dismiss install prompt" }).click();
    await expect(installButton(page)).toHaveCount(0);

    await page.reload();
    await expectPlaying(page);
    await offerInstall(page);
    await expect(installButton(page)).toHaveCount(0);

    // Refusing the banner is not refusing the app: the profile still offers it.
    await page.goto("/profile");
    await expect(page.getByText("app", { exact: true })).toBeVisible();
    await offerInstall(page);
    await expect(installButton(page)).toBeVisible();
  });

  test("the profile keeps a permanent way to install", async ({ page }) => {
    await seed(page);
    await page.goto("/profile");
    await expect(page.getByText("app", { exact: true })).toBeVisible();

    // No engagement gate here: this is the row a player goes looking for, so
    // it is on screen from a cold, zero-answer visit, where the quiz banner
    // would not be.
    await offerInstall(page);
    await expect(installButton(page)).toBeVisible();
  });
});

test.describe("an install prompt that fires before the app has hydrated", () => {
  test("is not lost: the profile still offers the button", async ({ page }) => {
    await seed(page);
    // Hold the app's scripts back. The document, with the inline head script
    // that catches the event, is already parsed; React is not running yet.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/_next/static/**/*.js", async (route) => {
      await gate;
      await route.fallback();
    });

    await page.goto("/profile", { waitUntil: "commit" });
    await expect(page.locator("main")).toBeAttached();
    await offerInstall(page);
    release();

    await expect(installButton(page)).toBeVisible();
  });
});

test.describe("install prompt layout", () => {
  // A phone with no install API: the manual route is a whole sentence.
  test.use({
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
  });

  for (const width of [360, 400]) {
    test(`the pitch keeps the full width on a ${width}px phone`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await seed(page, { answered: 10 });
      await page.addInitScript(() => {
        window.addEventListener("beforeinstallprompt", (e) => e.stopImmediatePropagation(), true);
      });
      await page.goto("/");
      await expectPlaying(page);

      const pitch = page.getByText("Put it on your home screen.");
      const steps = page.getByText("Open the browser menu and choose");
      await expect(pitch).toBeVisible();
      await expect(steps).toBeVisible();

      // Stacked, not squeezed side by side: the pitch is a few lines, not a column.
      const pitchBox = await pitch.boundingBox();
      const stepsBox = await steps.boundingBox();
      expect(pitchBox!.width).toBeGreaterThan(width * 0.7);
      expect(pitchBox!.height).toBeLessThan(80);
      expect(stepsBox!.y).toBeGreaterThanOrEqual(pitchBox!.y + pitchBox!.height - 1);

      // Nothing pushes the page sideways, and the dismiss stays on screen.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await expect(page.getByRole("button", { name: "dismiss install prompt" })).toBeInViewport();
    });
  }
});

/**
 * What the manual route says, per browser. Chromium plays every one of them, so
 * a real `beforeinstallprompt` is blocked to leave the manual copy on screen.
 */
const guides = [
  {
    name: "Firefox on Android",
    userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0",
    touch: true,
    copy: /Open the ⋮ menu and choose Install\./,
  },
  {
    name: "Samsung Internet",
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-S931B) AppleWebKit/537.36 SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36",
    touch: true,
    copy: /Add page to, then Home screen\./,
  },
  {
    name: "Chrome on iPhone",
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/130.0 Mobile/15E148 Safari/604.1",
    touch: true,
    copy: /Share \(in the address bar or the browser menu\), then Add to Home Screen\./,
  },
  {
    name: "Safari on a Mac",
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    touch: false,
    copy: /In the File menu, choose Add to Dock\./,
  },
  {
    name: "Firefox on desktop",
    userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
    touch: false,
    copy: /This browser cannot install web apps/,
  },
];

for (const guide of guides) {
  test.describe(`install instructions: ${guide.name}`, () => {
    test.use({ userAgent: guide.userAgent, hasTouch: guide.touch });

    test("the profile teaches this browser's own route", async ({ page }) => {
      await seed(page);
      await page.addInitScript(() => {
        window.addEventListener("beforeinstallprompt", (e) => e.stopImmediatePropagation(), true);
      });
      await page.goto("/profile");

      await expect(page.getByText("app", { exact: true })).toBeVisible();
      await expect(page.getByText(guide.copy)).toBeVisible();
      await expect(installButton(page)).toHaveCount(0);
    });
  });
}
