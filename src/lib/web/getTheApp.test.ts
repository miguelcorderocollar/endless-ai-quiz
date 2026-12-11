import { afterEach, describe, expect, it, vi } from "vitest";

import {
  APP_CTA_MIN_ANSWERED,
  GET_THE_APP,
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
  it("points at a page of ours until a store listing exists, never a dead link", () => {
    expect(GET_THE_APP.external).toBe(false);
    expect(GET_THE_APP.href).toBe("/landing#apps");
  });

  it("waits for ten answers", () => {
    expect(APP_CTA_MIN_ANSWERED).toBe(10);
    expect(showAppCta(9, false)).toBe(false);
    expect(showAppCta(10, false)).toBe(true);
  });

  it("remembers a dismissal, and only a dismissal", () => {
    const store = stubStorage();
    expect(isAppCtaDismissed()).toBe(false);
    dismissAppCta();
    expect(isAppCtaDismissed()).toBe(true);
    expect(showAppCta(500, isAppCtaDismissed())).toBe(false);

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
