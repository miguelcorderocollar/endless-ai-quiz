"use client";

import { useEffect, useSyncExternalStore } from "react";

import {
  dismissInstall,
  getInstallServerSnapshot,
  getInstallSnapshot,
  type InstallGuide,
  type InstallState,
  promptInstall,
  startInstallListener,
  subscribeInstall,
} from "@/lib/pwa/install";
import {
  getProgressServerSnapshot,
  getProgressSnapshot,
  subscribeProgress,
} from "@/lib/progress";
import { Button } from "./Button";

/**
 * Install affordances for the PWA build. Two placements, one store:
 *
 * - `InstallBanner` sits under the quiz, and only for someone who has already
 *   answered enough questions to plausibly want the app. The original never
 *   nags, and an install prompt aimed at a first-time visitor is exactly the
 *   kind of thing that loses them. One "no" and it never comes back.
 * - `InstallRow` lives on the profile, where a player who wants it goes to
 *   look. Never dismissed, always available.
 */

const BANNER_MIN_ANSWERED = 10;

function useInstall(): InstallState {
  useEffect(startInstallListener, []);
  return useSyncExternalStore(
    subscribeInstall,
    getInstallSnapshot,
    getInstallServerSnapshot,
  );
}

/** The button, or the platform's manual route when there is no API to call. */
function InstallActions({ state }: { state: InstallState }) {
  if (state.canPrompt) {
    return (
      <Button size="md" onClick={() => void promptInstall()} className="shrink-0">
        install
      </Button>
    );
  }

  return <InstallSteps guide={state.guide} />;
}

/** The manual route for this browser; each one is what that browser really shows. */
function InstallSteps({ guide }: { guide: InstallGuide }) {
  const hint = (children: React.ReactNode) => (
    <p className="min-w-0 text-sm leading-relaxed text-muted">{children}</p>
  );
  switch (guide) {
    case "ios":
      return hint(
        <>
          Tap <span className="text-paper">Share</span> (in the address bar or the
          browser menu), then <span className="text-paper">Add to Home Screen</span>.
        </>,
      );
    case "samsung":
      return hint(
        <>
          Open the menu, choose <span className="text-paper">Add page to</span>, then{" "}
          <span className="text-paper">Home screen</span>.
        </>,
      );
    case "firefox-android":
      return hint(
        <>
          Open the <span className="text-paper">⋮</span> menu and choose{" "}
          <span className="text-paper">Install</span>.
        </>,
      );
    case "safari-desktop":
      return hint(
        <>
          In the <span className="text-paper">File</span> menu, choose{" "}
          <span className="text-paper">Add to Dock</span>.
        </>,
      );
    case "unsupported":
      return hint(
        <>This browser cannot install web apps. Chrome, Edge or Safari can; the quiz works here either way.</>,
      );
    default:
      return hint(
        <>
          Open the browser menu and choose{" "}
          <span className="text-paper">Install app</span>.
        </>,
      );
  }
}

export function InstallBanner() {
  const state = useInstall();
  const progress = useSyncExternalStore(
    subscribeProgress,
    getProgressSnapshot,
    getProgressServerSnapshot,
  );

  if (state.installed || state.dismissed) return null;
  if (progress.answered < BANNER_MIN_ANSWERED) return null;
  if (!state.canPrompt && !state.needsIOSInstructions && !state.needsManualInstructions) {
    return null;
  }

  return (
    <div className="rise mt-10 border-t border-ink-line pt-4">
      {/*
        Stacked on a phone, side by side from `sm`. The manual route is a whole
        sentence ("Open the browser menu and choose Install app."), so beside
        the pitch in one row it took the width and squeezed the pitch to a
        word per line. Both parts shrink (`min-w-0`), none is a fixed column.
      */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <p className="text-sm leading-relaxed text-muted sm:flex-1">
          Put it on your home screen. It opens fullscreen and works offline.
        </p>
        <div className="flex items-start justify-between gap-3 sm:max-w-xs sm:shrink-0 sm:items-center">
          <InstallActions state={state} />
          <button
            type="button"
            onClick={dismissInstall}
            aria-label="dismiss install prompt"
            className="label cursor-pointer text-muted transition-colors hover:text-fail"
          >
            ×
          </button>
        </div>
      </div>
    </div>
  );
}

export function InstallRow() {
  const state = useInstall();
  if (state.installed) return null;

  return (
    <div className="mt-8 border-t border-ink-line pt-6">
      <p className="label text-muted">app</p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="max-w-xs text-sm leading-relaxed text-muted">
          Launch from your home screen: fullscreen, no browser chrome, and the
          quiz keeps working without a connection.
        </p>
        <InstallActions state={state} />
      </div>
    </div>
  );
}
