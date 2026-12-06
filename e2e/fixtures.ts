import { expect, test as base } from "@playwright/test";
import type { Page } from "@playwright/test";

import { encodeQuestion } from "../src/lib/questions/bankCodec";
import type { Question } from "../src/lib/questions/schema";

declare global {
  interface Window {
    /** Set by the fake `beforeinstallprompt` below. */
    __installPromptShown?: boolean;
  }
}

/**
 * Every spec here runs against a seeded bank, with Convex cut off.
 *
 * The web plays from the versioned local bank and nothing else (#67), so
 * "seeded" means `/bank.json` is served from a route instead of the one the
 * build generated. Two reasons, and the second is the important one. A bank
 * that follows `content/questions/*.json` would break assertions for reasons
 * that have nothing to do with the app. More to the point, Convex is cut off, so
 * the guest path runs exactly as a player on a plane has it, and a stray Convex
 * call from the quiz would fail the spec instead of quietly succeeding.
 *
 * `questions` must satisfy `questionSchema`. They are shaped by hand so the
 * suite has no dependency on the real content.
 *
 * One question per bank by default. `PlayQuiz` picks the opening question at
 * random from the playable bank, so a two-question bank makes half the specs
 * flip between them run to run.
 */

export type SeedQuestion = {
  id: string;
  text: string;
  options: [string, string, string, string];
  answer: string;
  explanation: string;
  source?:
    | { kind: "wikipedia"; title: string; label: string }
    | { kind: "url"; url: string; label: string }
    | { kind: "none" };
};

/** The answer is the last option, so "click the first one" is a wrong answer. */
export const QUESTION: SeedQuestion = {
  id: "con-9001",
  text: "Which field studies systems that perform tasks we associate with human intelligence?",
  options: ["Robotics", "Networking", "Cryptography", "Machine learning"],
  answer: "Machine learning",
  explanation:
    "Machine learning is the subfield of AI concerned with systems that improve from data rather than from hand-written rules.",
  source: { kind: "wikipedia", title: "Machine learning", label: "Wikipedia" },
};

/** Same shape, no verifiable source: the Learn button must not render. */
export const UNSOURCED_QUESTION: SeedQuestion = {
  id: "con-9002",
  text: "Which of these is a model that was never actually published?",
  options: ["GPT-2", "ResNet", "AlexNet", "a fictional model"],
  answer: "a fictional model",
  explanation:
    "This question exists to exercise the branch where a source is missing, so the Learn button stays hidden.",
  source: { kind: "none" },
};

export const SECOND_QUESTION: SeedQuestion = {
  id: "con-9003",
  text: "What is the name of the subfield concerned with training on data?",
  options: ["Machine learning", "Typography", "Cartography", "Etching"],
  answer: "Machine learning",
  explanation: "The other three are not fields of study at all.",
};

export const DEFAULT_BANK: SeedQuestion[] = [QUESTION];

export const CONVEX_URL_GLOB = "**/*";

function question(row: SeedQuestion): Question {
  return {
    ...row,
    category: "concepts",
    tags: [],
    difficulty: 3,
    answerAliases: [],
    status: "published" as const,
    addedAt: "2026-01-01",
    source: row.source ?? {
      kind: "wikipedia",
      title: "Artificial intelligence",
      label: "Wikipedia",
    },
  };
}

type Options = {
  /**
   * The bank to serve as `/bank.json`. `null` serves nothing of its own, so the
   * page gets the bank the build generated; only the spec that pins that file
   * (`offline.spec.ts`, "the worker precaches the bundled bank") may use it.
   * Defaults to one question so specs are deterministic —
   * `PlayQuiz` opens on a random playable question, and two seeded questions
   * make half the runs flip.
   */
  questions?: SeedQuestion[] | null;
  answered?: number;
  /** Ids already answered right, as the local progress holds them. */
  done?: string[];
  /**
   * Ids whose served row has an answer key that matches none of its options,
   * as a corrupt bank row would (#194). The rest of the bank stays valid.
   */
  brokenKeys?: string[];
  /** Raw outbox rows, for the sync chip and drain specs. */
  outbox?: {
    questionId: string;
    picked: string;
    account: string | null;
    at: number;
  }[];
};

/**
 * Seeds the bank and localStorage before any page script runs, and cuts Convex
 * off so every query fails.
 *
 * Cutting it off takes two calls, because Convex talks over a WebSocket:
 * `page.route` never sees the sync connection, so an HTTP-only block lets the
 * real deployment answer and quietly replaces the seeded questions with
 * whatever is published that minute. The specs would still pass,
 * just about the wrong questions.
 */
export async function seed(page: Page, options: Options = {}): Promise<void> {
  const { questions = DEFAULT_BANK, answered = 0, done = [], brokenKeys = [], outbox = [] } = options;

  await page.route(CONVEX_URL_GLOB, async (route) => {
    if (route.request().url().includes("convex")) return route.abort("failed");
    return route.fallback();
  });
  await page.routeWebSocket(/convex/, (socket) => socket.close());

  if (questions !== null) {
    const bank = {
      version: "e2e0000000a1",
      generatedAt: "2026-01-01T00:00:00.000Z",
      count: questions.length,
      questions: questions.map((row) => {
        const encoded = encodeQuestion(question(row));
        return brokenKeys.includes(encoded.id) ? { ...encoded, answerKey: "0".repeat(64) } : encoded;
      }),
    };
    // On the context, not the page: the service worker precaches and refreshes
    // `/bank.json` itself, and only context routes see its requests. A page
    // route would let the worker cache the build's real bank over this one.
    await page.context().route("**/bank.json", (route) =>
      route.fulfill({ json: bank, headers: { "cache-control": "no-store" } }),
    );
  }

  await page.addInitScript(
    ({ answeredCount, doneIds, outboxRows }) => {
      if (answeredCount > 0 || doneIds.length > 0) {
        window.localStorage.setItem(
          "endless-ai:progress:v1",
          JSON.stringify({
            rating: 1000,
            answered: answeredCount,
            correct: Math.floor(answeredCount / 2),
            streak: 3,
            lastPlayed: new Date().toISOString(),
            completed: doneIds,
            recent: [],
          }),
        );
      }
      if (outboxRows.length > 0) {
        window.localStorage.setItem(
          "endless-ai:answer-outbox:v1",
          JSON.stringify(
            outboxRows.map((row, i) => ({ eventId: `e2e-${i}`, ...row })),
          ),
        );
      }
    },
    {
      answeredCount: answered,
      doneIds: done,
      outboxRows: outbox,
    },
  );
}

/**
 * Waits until the app is genuinely installed, not merely controlled.
 *
 * Those are different moments, and conflating them is a flake. The worker
 * precaches `ROUTES` during `install`, and only when `activate` runs does it call
 * `clients.claim()` — so `controller !== null` flips the moment the page is
 * claimed, which is *before* `warmAssetCache()` has finished fetching the
 * `/_next/static/...` chunks those routes reference.
 *
 * Cut the network in that window and a spec gets the cached HTML with no way to
 * load its scripts: the document renders, React never hydrates, and the page
 * sits on its server-rendered frame for the rest of the test. Nothing under
 * test has failed — the spec cut the network before the app was ready. It is
 * load-dependent too, so it shows up once every few runs on a busy machine and
 * never on an idle one, which is exactly the shape of a bug you stop trusting.
 *
 * So this waits for the real postcondition: every chunk the shell documents
 * reference is in a cache. That is what "installed" means to a player, and it is
 * observable from the page without the app having to announce anything.
 *
 * Deliberately not `waitForTimeout`. A fixed wait is the same race with extra
 * steps — it just fails less obviously.
 */
export async function installApp(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  // Read `/` from the cache: going to the network for it here would be fine
  // online but is the one request this whole helper exists to avoid needing.
  await page.waitForFunction(async () => {
    const urls = [
      ...new Set(
        [
          ...(
            await (await fetch("/", { cache: "force-cache" })).text()
          ).matchAll(/\/_next\/static\/[A-Za-z0-9._~%/-]+/g),
        ].map((m) => m[0]),
      ),
    ];
    if (urls.length === 0) return false;
    for (const url of urls) {
      if (!(await caches.match(url))) return false;
    }
    return true;
  });
}

/**
 * Fires a synthetic `beforeinstallprompt` at an app that has already mounted.
 *
 * Chromium only fires the real one after engagement heuristics a test cannot
 * reach, and it fires it inconsistently, so relying on it makes the install
 * specs a coin flip. Dispatching it once, after the quiz is on screen, exercises
 * the same handler and the same deferred-prompt shape every run. The payload
 * is the part the app owns; whether the browser then shows a real dialog is not
 * ours to assert.
 */
export async function offerInstall(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__installPromptShown = false;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: () => {
        window.__installPromptShown = true;
        return Promise.resolve();
      },
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    });
    window.dispatchEvent(event);
  });
}

/** Waits out the first paint, which is the quiz or a named degraded frame. */
export async function expectPlaying(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("main ul li button")).toHaveCount(4);
}

export const test = base;
export { expect };
