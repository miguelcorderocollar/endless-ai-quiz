import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_SETTINGS, sanitizeSettings } from "../quiz/settings";
import {
  getSettingsServerSnapshot,
  getSettingsSnapshot,
  readSettings,
  resetSettingsCache,
  subscribeSettings,
  updateSettings,
} from "./settings";

const KEY = "endless-ai:settings:v1";
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  resetSettingsCache();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } });
});

describe("the stored settings (#148)", () => {
  it("explanations are on until the player turns them off", () => {
    expect(readSettings()).toEqual({ explanations: true });
    expect(getSettingsServerSnapshot()).toEqual(DEFAULT_SETTINGS);
  });

  it("round-trips a change and tells subscribers", () => {
    const heard = vi.fn();
    const stop = subscribeSettings(heard);
    updateSettings({ explanations: false });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(getSettingsSnapshot()).toEqual({ explanations: false });
    expect(JSON.parse(storage.get(KEY)!)).toEqual({ explanations: false });
    resetSettingsCache();
    expect(getSettingsSnapshot()).toEqual({ explanations: false });
    stop();
    updateSettings({ explanations: true });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each([["{{ nope"], ["42"], ["null"], ["[false]"], ['"off"'], ['{"explanations":"no"}'], ['{"explanations":0}']])(
    "reads %s as the defaults",
    (raw) => {
      storage.set(KEY, raw);
      expect(readSettings()).toEqual(DEFAULT_SETTINGS);
    },
  );

  it("keeps a valid field and drops what it does not know", () => {
    expect(sanitizeSettings({ explanations: false, theme: "light" })).toEqual({ explanations: false });
  });
});
