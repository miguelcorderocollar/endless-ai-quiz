"use client";

import { useSyncExternalStore } from "react";

import {
  getSettingsServerSnapshot,
  getSettingsSnapshot,
  subscribeSettings,
  updateSettings,
} from "@/lib/web/settings";

/**
 * The settings on the profile (#148). One for now: whether the explanation
 * opens by itself after an answer. Stored on this device like everything else
 * the web keeps (`src/lib/web/settings.ts`).
 */
export function SettingsSection() {
  const settings = useSyncExternalStore(
    subscribeSettings,
    getSettingsSnapshot,
    getSettingsServerSnapshot,
  );
  const on = settings.explanations;

  return (
    <div className="mt-8 border-t border-ink-line pt-6">
      <p className="label text-muted">settings</p>
      {/* The whole row is the switch, so the target is the row, not the 40 px track. */}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => updateSettings({ explanations: !on })}
        className="group mt-1 flex min-h-12 w-full cursor-pointer items-center justify-between gap-6 py-2 text-left"
      >
        <span>
          <span className="block text-option text-paper">Explanations</span>
          <span className="mt-0.5 block text-body-sm text-muted">
            {on
              ? "Shown after every answer, with the Learn link."
              : "Hidden. Tap “why” after an answer to open one."}
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`flex h-6 w-11 shrink-0 items-center border p-0.5 transition-colors duration-150 ${
            on ? "justify-end border-signal bg-signal" : "justify-start border-muted group-hover:border-paper/60"
          }`}
        >
          <span className={`block h-full w-4 ${on ? "bg-ink" : "bg-muted"}`} />
        </span>
      </button>
    </div>
  );
}
