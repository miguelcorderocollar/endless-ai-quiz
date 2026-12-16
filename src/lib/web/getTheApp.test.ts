import { afterEach, describe, expect, it, vi } from "vitest";

import {
  APP_COMING_SOON_HREF,
  APP_CTA_MIN_ANSWERED,
  GET_THE_APP,
  isAppAvailable,
  dismissAppCta,
  isAppCtaDismissed,
  resetAppCtaDismissal,
  showAppCta,
} from "./getTheApp";

function stubStorage(store = new Map<string, string>()) {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("get the app (#117)", () => {
  const LIVE = { ...GET_THE_APP, url: "https://play.google.com/store/apps/details?id=app.endlessai" };

  it("has no app to offer until a store listing is configured", () => {
    expect(GET_THE_APP.url).toBeNull();
    expect(isAppAvailable()).toBe(false);
    expect(APP_COMING_SOON_HREF).toBe("/landing#apps");
  });

  it("only counts a real https listing as available", () => {
    expect(isAppAvailable(LIVE)).toBe(true);
    expect(isAppAvailable({ ...LIVE, url: null })).toBe(false);
    expect(isAppAvailable({ ...LIVE, url: "" })).toBe(false);
    expect(isAppAvailable({ ...LIVE, url: "/landing#apps" })).toBe(false);
    expect(isAppAvailable({ ...LIVE, url: "http://example.com/app.apk" })).toBe(false);
  });

  it("never shows while the app is not out, however much the player has answered", () => {
    expect(showAppCta(10, false)).toBe(false);
    expect(showAppCta(500, false)).toBe(false);
    expect(showAppCta(500, false, { ...LIVE, url: null })).toBe(false);
  });

  it("waits for ten answers once the app is out", () => {
    expect(APP_CTA_MIN_ANSWERED).toBe(10);
    expect(showAppCta(9, false, LIVE)).toBe(false);
    expect(showAppCta(10, false, LIVE)).toBe(true);
    expect(showAppCta(10, true, LIVE)).toBe(false);
  });

  it("remembers a dismissal, and only a dismissal", () => {
    const store = stubStorage();
    expect(isAppCtaDismissed()).toBe(false);
    dismissAppCta();
    expect(isAppCtaDismissed()).toBe(true);
    expect(showAppCta(500, isAppCtaDismissed(), LIVE)).toBe(false);

    store.set("endless-ai:app-cta-dismissed:v1", "yes please");
    expect(isAppCtaDismissed()).toBe(false);

    dismissAppCta();
    resetAppCtaDismissal();
    expect(isAppCtaDismissed()).toBe(false);
  });

  it("reads as not dismissed when storage is unavailable", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("private mode");
        },
      },
    });
    expect(isAppCtaDismissed()).toBe(false);
  });
});
