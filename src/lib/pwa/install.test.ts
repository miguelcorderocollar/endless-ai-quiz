import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EARLY_PROMPT_KEY, EARLY_PROMPT_SCRIPT } from "./earlyPrompt";

/**
 * The install store's platform branches.
 *
 * In a browser these are driven by `matchMedia`, the user agent and an event
 * the browser may or may not fire. Chromium fires `beforeinstallprompt` on
 * localhost, iOS never does, and a headless run cannot be made to reproduce
 * either on demand. So the four branches are pinned here against stubbed
 * globals, and `e2e/pwa.spec.ts` covers the part that actually needs a browser:
 * that the affordance is wired to the store at all.
 */

type FakeWindow = {
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  matchMedia: (query: string) => { matches: boolean; addEventListener: () => void };
  localStorage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
  };
};

function stub(options: {
  standalone?: boolean;
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  dismissed?: boolean;
  /** A `beforeinstallprompt` that fired before the store started. */
  earlyPrompt?: Event;
}) {
  const storage = new Map<string, string>();
  if (options.dismissed) storage.set("endless-ai:install-dismissed:v1", "1");

  const win: FakeWindow & { __earlyInstallPrompt?: Event } = {
    __earlyInstallPrompt: options.earlyPrompt,
    addEventListener: (type, listener) => {
      listeners.set(type, listener);
    },
    matchMedia: (query) => ({
      matches: options.standalone === true && query.includes("standalone"),
      addEventListener: () => {},
    }),
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: (key) => void storage.delete(key),
    },
  };

  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  Object.defineProperty(globalThis, "navigator", {
    value: {
      userAgent: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64)",
      platform: options.platform ?? "Linux x86_64",
      maxTouchPoints: options.maxTouchPoints ?? 0,
      standalone: options.standalone === true,
    },
    configurable: true,
  });

  return {
    stored: () => storage.get("endless-ai:install-dismissed:v1"),
    fire: (type: string, event: Event) => listeners.get(type)?.(event),
    hasListener: (type: string) => listeners.has(type),
  };
}

const listeners = new Map<string, (event: Event) => void>();

/** Fresh module per test: the store keeps a `started` guard and cached state. */
async function load() {
  vi.resetModules();
  return import("@/lib/pwa/install");
}

beforeEach(() => {
  listeners.clear();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isIOS", () => {
  it("reads an iPhone from the user agent", async () => {
    stub({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
    const { isIOS } = await load();
    expect(isIOS()).toBe(true);
  });

  it("reads a touch-enabled Mac as an iPad, which is what iPadOS reports", async () => {
    stub({ platform: "MacIntel", maxTouchPoints: 5 });
    const { isIOS } = await load();
    expect(isIOS()).toBe(true);
  });

  it("leaves a desktop alone", async () => {
    stub({ platform: "Linux x86_64", maxTouchPoints: 0 });
    const { isIOS } = await load();
    expect(isIOS()).toBe(false);
  });
});

describe("startInstallListener", () => {
  it("offers instructions on iOS, where there is no install API", async () => {
    stub({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot()).toMatchObject({
      installed: false,
      canPrompt: false,
      needsIOSInstructions: true,
      needsManualInstructions: false,
    });
  });

  it("offers the browser menu on an Android phone with no prompt yet", async () => {
    stub({ userAgent: "Mozilla/5.0 (Linux; Android 15)", maxTouchPoints: 5 });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot()).toMatchObject({
      needsIOSInstructions: false,
      needsManualInstructions: true,
    });
  });

  it("offers nothing on a desktop, where the menu path is not worth teaching", async () => {
    stub({ maxTouchPoints: 0 });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot()).toMatchObject({
      needsIOSInstructions: false,
      needsManualInstructions: false,
    });
  });

  it("listsens for nothing at all once launched from the home screen", async () => {
    const harness = stub({ standalone: true });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot().installed).toBe(true);
    expect(harness.hasListener("beforeinstallprompt")).toBe(false);
  });

  it("restores a remembered refusal", async () => {
    stub({ dismissed: true });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot().dismissed).toBe(true);
  });

  it("is idempotent, so a remount does not stack listeners", async () => {
    stub({ maxTouchPoints: 5 });
    const { startInstallListener } = await load();

    startInstallListener();
    const once = listeners.size;
    startInstallListener();

    // `beforeinstallprompt` and `appinstalled`; the display-mode query has its
    // own subscription. A second call must add nothing.
    expect(once).toBe(2);
    expect(listeners.size).toBe(once);
  });
});

describe("beforeinstallprompt", () => {
  it("turns a prompt into the one button, and suppresses Chrome's own banner", async () => {
    const harness = stub({ maxTouchPoints: 5 });
    const { getInstallSnapshot, startInstallListener } = await load();
    startInstallListener();

    let defaultPrevented = false;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.preventDefault = () => {
      defaultPrevented = true;
    };
    Object.assign(event, {
      prompt: () => Promise.resolve(),
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    });
    harness.fire("beforeinstallprompt", event);

    expect(defaultPrevented).toBe(true);
    expect(getInstallSnapshot()).toMatchObject({
      canPrompt: true,
      // The button replaces the instructions rather than stacking with them.
      needsManualInstructions: false,
    });
  });

  it("marks the app installed when the prompt is accepted", async () => {
    const harness = stub({ maxTouchPoints: 5 });
    const { getInstallSnapshot, promptInstall, startInstallListener } = await load();
    startInstallListener();

    harness.fire(
      "beforeinstallprompt",
      Object.assign(new Event("beforeinstallprompt"), {
        prompt: () => Promise.resolve(),
        userChoice: Promise.resolve({ outcome: "accepted" as const }),
      }),
    );

    await expect(promptInstall()).resolves.toBe(true);
    expect(getInstallSnapshot().installed).toBe(true);
  });

  it("reports that there was nothing to open when no prompt arrived", async () => {
    stub({ maxTouchPoints: 5 });
    const { promptInstall, startInstallListener } = await load();
    startInstallListener();

    await expect(promptInstall()).resolves.toBe(false);
  });

  it("installs on `appinstalled`", async () => {
    const harness = stub({ maxTouchPoints: 5 });
    const { getInstallSnapshot, startInstallListener } = await load();
    startInstallListener();

    harness.fire("appinstalled", new Event("appinstalled"));

    expect(getInstallSnapshot().installed).toBe(true);
    expect(getInstallSnapshot().canPrompt).toBe(false);
  });
});

describe("dismissInstall", () => {
  it("persists the refusal so it survives a reload", async () => {
    const harness = stub({ maxTouchPoints: 5 });
    const { dismissInstall, getInstallSnapshot, startInstallListener } = await load();
    startInstallListener();

    dismissInstall();

    expect(getInstallSnapshot().dismissed).toBe(true);
    expect(harness.stored()).toBe("1");

    const reloaded = await load();
    reloaded.startInstallListener();
    expect(reloaded.getInstallSnapshot().dismissed).toBe(true);
  });

  it("can be undone", async () => {
    const harness = stub({ maxTouchPoints: 5, dismissed: true });
    const { getInstallSnapshot, resetInstallDismissal, startInstallListener } =
      await load();
    startInstallListener();

    resetInstallDismissal();

    expect(getInstallSnapshot().dismissed).toBe(false);
    expect(harness.stored()).toBeUndefined();
  });
});

describe("useSyncExternalStore contract", () => {
  it("keeps the same object identity until something changes", async () => {
    stub({ maxTouchPoints: 5 });
    const { getInstallSnapshot, startInstallListener } = await load();

    const before = getInstallSnapshot();
    expect(getInstallSnapshot()).toBe(before);

    startInstallListener();
    const after = getInstallSnapshot();
    expect(after).not.toBe(before);
    expect(getInstallSnapshot()).toBe(after);
  });

  it("serves a frozen server snapshot that hydration can match", async () => {
    const { getInstallServerSnapshot } = await load();
    const snapshot = getInstallServerSnapshot();

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(getInstallServerSnapshot()).toBe(snapshot);
    expect(snapshot).toMatchObject({ installed: false, dismissed: false });
  });
});

describe("an install prompt that fired before the store started", () => {
  const prompt = () =>
    Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: vi.fn(() => Promise.resolve()),
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    });

  it("is picked up on start, so the button is offered", async () => {
    stub({ maxTouchPoints: 5, earlyPrompt: prompt() });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot()).toMatchObject({
      canPrompt: true,
      needsManualInstructions: false,
    });
  });

  it("opens the very prompt that was caught", async () => {
    const early = prompt();
    stub({ maxTouchPoints: 5, earlyPrompt: early });
    const { promptInstall, startInstallListener } = await load();
    startInstallListener();

    await expect(promptInstall()).resolves.toBe(true);

    expect(early.prompt).toHaveBeenCalledTimes(1);
  });

  it("is ignored once the app is installed", async () => {
    stub({ standalone: true, earlyPrompt: prompt() });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot().canPrompt).toBe(false);
  });

  it("is what the inline head script stores, and it suppresses Chrome's banner", () => {
    const handlers = new Map<string, (event: Event) => void>();
    const win: Record<string, unknown> = {
      addEventListener: (type: string, handler: (event: Event) => void) => void handlers.set(type, handler),
    };
    new Function("window", EARLY_PROMPT_SCRIPT)(win);

    let prevented = false;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.preventDefault = () => void (prevented = true);
    handlers.get("beforeinstallprompt")!(event);

    expect(prevented).toBe(true);
    expect(win[EARLY_PROMPT_KEY]).toBe(event);
  });
});

describe("detectInstallGuide", () => {
  const ua = {
    iphoneSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/130.0 Mobile/15E148 Safari/604.1",
    iphoneEdge: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 EdgiOS/130.0 Mobile/15E148 Safari/605.1.15",
    androidChrome: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
    androidFirefox: "Mozilla/5.0 (Android 15; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0",
    samsung: "Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-S931B) AppleWebKit/537.36 SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36",
    macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
    macEdge: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0",
    linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
    linuxChrome: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36",
  };

  it.each([
    ["Safari on iPhone", ua.iphoneSafari, "iPhone", 5, "ios"],
    ["Chrome on iPhone", ua.iphoneChrome, "iPhone", 5, "ios"],
    ["Edge on iPhone", ua.iphoneEdge, "iPhone", 5, "ios"],
    ["iPadOS, which reports a Mac", ua.macSafari, "MacIntel", 5, "ios"],
    ["Samsung Internet", ua.samsung, "Linux armv8l", 5, "samsung"],
    ["Firefox on Android", ua.androidFirefox, "Linux armv8l", 5, "firefox-android"],
    ["Chrome on Android", ua.androidChrome, "Linux armv8l", 5, "menu"],
    ["Safari on a Mac", ua.macSafari, "MacIntel", 0, "safari-desktop"],
    ["Chrome on a Mac", ua.macChrome, "MacIntel", 0, "menu"],
    ["Edge on a Mac", ua.macEdge, "MacIntel", 0, "menu"],
    ["Firefox on desktop", ua.linuxFirefox, "Linux x86_64", 0, "unsupported"],
    ["Chrome on Linux", ua.linuxChrome, "Linux x86_64", 0, "menu"],
  ] as const)("%s", async (_name, userAgent, platform, touch, expected) => {
    const { detectInstallGuide } = await load();
    expect(detectInstallGuide(userAgent, platform, touch)).toBe(expected);
  });

  it("lands in the store snapshot", async () => {
    stub({ userAgent: ua.androidFirefox, maxTouchPoints: 5 });
    const { getInstallSnapshot, startInstallListener } = await load();

    startInstallListener();

    expect(getInstallSnapshot().guide).toBe("firefox-android");
  });
});
