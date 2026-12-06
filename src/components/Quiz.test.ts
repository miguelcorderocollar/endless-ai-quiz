// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { Quiz } from "./Quiz";
import type { Question } from "@/lib/questions/schema";
import { PlayQuiz } from "./PlayQuiz";
import { readProgress, updateProgress } from "@/lib/progress";
import { EMPTY_PROGRESS } from "@/lib/quiz/progress";
import { encodeQuestion, lazyQuestion } from "@/lib/questions/bankCodec";
import type { LoadedBank } from "@/lib/questions/fallback";
import { clearQuizSession } from "@/lib/web/session";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), reveal: vi.fn(), record: vi.fn(),
  loadBank: vi.fn(), loadedBank: vi.fn(),
  auth: { isAuthenticated: false, isLoading: false },
  serverCompleted: undefined as string[] | undefined,
}));
vi.mock("convex/react", () => ({
  useConvex: () => client,
  useConvexAuth: () => mocks.auth,
  useQuery: () => mocks.serverCompleted,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "answers:reveal" ? mocks.reveal : mocks.record,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("./InstallPrompt", () => ({ InstallBanner: () => null }));
vi.mock("./SyncStatus", () => ({ SyncStatus: () => null }));
vi.mock("./UpdatePrompt", () => ({ UpdatePrompt: () => null }));
vi.mock("@/lib/questions/fallback", () => ({
  loadBank: mocks.loadBank, loadedBank: mocks.loadedBank,
}));
const client = { query: mocks.query };

let root: Root;
let host: HTMLDivElement;
let sequence = 0;

function button(text: string) {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}
async function click(text: string) {
  await act(async () => { button(text).click(); });
}
const heading = () => host.querySelector("h1")?.textContent;

/** A full question whose right option is always "Right option". */
function fullQuestion(over: Partial<Question> = {}): Question {
  const n = ++sequence;
  return {
    id: `con-${n}`, text: `Bank question ${n}?`,
    options: ["Wrong option", "Right option", "Third option", "Fourth option"],
    answer: "Right option", explanation: "Bank explanation", source: { kind: "none" },
    category: "concepts", difficulty: 2, tags: [], answerAliases: [],
    status: "published", addedAt: "2026-01-01", ...over,
  };
}
/** The bank this device loaded (#105): keyed rows, answers decoded on demand. */
function bankOf(...questions: Question[]): LoadedBank {
  const rows = questions.map(encodeQuestion);
  const bank: LoadedBank = {
    version: "v", generatedAt: "2026-01-01T00:00:00Z", questions: rows.map(lazyQuestion), rows,
  };
  mocks.loadedBank.mockReturnValue(bank);
  mocks.loadBank.mockResolvedValue(bank);
  return bank;
}
const mountPlay = () => act(async () => { root.render(createElement(PlayQuiz)); });
const answerFree = (q: Question): Question => ({ ...q, answer: "", explanation: "" });
const mountQuiz = (bank: Question[], initial: Question = bank[0]!) =>
  act(async () => { root.render(createElement(Quiz, {
    bank, initial, categories: new Set<Question["category"]>(),
  })); });
/** Answers right and moves on until the run ends, returning the ids shown in order. */
async function playOut(limit = 200): Promise<string[]> {
  const shown: string[] = [];
  for (let i = 0; i < limit; i++) {
    const text = heading();
    if (!host.querySelector("main ul button")) break;
    shown.push(text ?? "");
    await click("Right option");
    await click("next");
  }
  return shown;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.auth.isAuthenticated = false;
  mocks.auth.isLoading = false;
  mocks.serverCompleted = undefined;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  window.dispatchEvent(new Event("online"));
  // Node 26 exposes an unavailable localStorage global that Vitest can copy
  // over jsdom's storage. Use a fresh Storage implementation for each mount.
  const storage = new Map<string, string>();
  Object.defineProperty(window, "localStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => storage.clear(),
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  } });
  const session = new Map<string, string>();
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => { session.set(key, value); },
    removeItem: (key: string) => { session.delete(key); },
    clear: () => session.clear(),
  } });
  updateProgress({ ...EMPTY_PROGRESS });
  clearQuizSession();
  mocks.loadedBank.mockReturnValue(null);
  mocks.loadBank.mockResolvedValue(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe("the web plays from the local bank, graded on the device (#91, #67)", () => {
  async function draw() {
    const q = fullQuestion();
    bankOf(q);
    await mountPlay();
    expect(heading()).toBe(q.text);
    return q;
  }

  it("draws from the loaded bank and makes no Convex call, no reveal, no checking state", async () => {
    await draw();
    await act(async () => { button("Wrong option").click(); });
    expect(mocks.reveal).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.textContent).not.toMatch(/checking/i);
    expect(host.textContent).toContain("not quite");
    expect(host.textContent).toContain("Bank explanation");
    expect(readProgress().answered).toBe(1);
    expect(readProgress().correct).toBe(0);
  });

  it("grades a right pick from the bank row's key", async () => {
    const q = await draw();
    await click("Right option");
    expect(host.textContent).toContain("correct");
    expect(host.textContent).not.toContain("not quite");
    expect(readProgress().completed).toEqual([q.id]);
  });
});

describe("a question the card cannot grade by itself (#91)", () => {
  // Questions from the bank carry their answer, so the web no longer produces
  // answer-free ones; `Quiz` still resolves them against the bank row, which
  // these exercise by mounting it directly.
  it("holds a pick that beats the bank load, silently, then grades it", async () => {
    let finish!: (bank: LoadedBank) => void;
    const q = fullQuestion();
    const bank = bankOf(q);
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await mountQuiz([answerFree(q)]);
    await click("Wrong option");
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.textContent).not.toContain("not quite");
    // The held option is marked, and the rest are inert while it waits.
    expect(button("Wrong option").getAttribute("aria-busy")).toBe("true");
    expect(button("Right option").disabled).toBe(true);
    await click("Right option"); // a second tap while the first is held is ignored
    await act(async () => { finish(bank); });
    expect(host.textContent).toContain("not quite");
    expect(readProgress().answered).toBe(1);
  });

  it("ends a held pick in the skip path when the bank never arrives", async () => {
    const q = fullQuestion();
    await mountQuiz([answerFree(q)]);
    // `loadBank` is bounded (BANK_TIMEOUT_MS) and reports a timeout as null.
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockResolvedValue(null);
    await click("Wrong option");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Try again or skip");
    expect(button("Wrong option").getAttribute("aria-busy")).toBeNull();
    expect(button("Wrong option").disabled).toBe(false);
    expect(readProgress().answered).toBe(0);
  });

  it("drops a held pick whose screen is gone before the bank arrives", async () => {
    let finish!: (bank: LoadedBank) => void;
    const q = fullQuestion();
    const bank = bankOf(q);
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await mountQuiz([answerFree(q)]);
    await click("Wrong option");
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { finish(bank); });
    expect(readProgress().answered).toBe(0);
    expect(window.localStorage.getItem("endless-ai:answer-outbox:v1")).toBeNull();
  });

  it("allows skipping when the bank has different text", async () => {
    const question = answerFree(fullQuestion({ text: "Cached text?", options: ["a", "b", "c", "d"] }));
    const next = fullQuestion({ text: "Next cached question?", options: ["a", "b", "c", "d"] });
    const keyed = encodeQuestion({ ...question, text: "Changed bundled text?", answer: "a", explanation: "x" });
    mocks.loadedBank.mockReturnValue({
      version: "v", generatedAt: "2026-01-01T00:00:00Z", questions: [lazyQuestion(keyed)], rows: [keyed],
    });
    await mountQuiz([question, next], question);
    await click("a");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click("skip this question");
    expect(heading()).toBe(next.text);
    expect(readProgress().answered).toBe(0);
    expect(mocks.reveal).not.toHaveBeenCalled();
  });
});

describe("one draw, online or offline (#67)", () => {
  const setOnline = (online: boolean) => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: online });
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  };

  it("never shows a question already answered right, until the bank is spent", async () => {
    const all = Array.from({ length: 8 }, () => fullQuestion());
    const done = all.slice(0, 5);
    bankOf(...all);
    updateProgress({ ...EMPTY_PROGRESS, completed: done.map((q) => q.id) });
    await mountPlay();
    const shown = await playOut();
    // The three still to play, each exactly once, then the complete frame.
    expect([...shown].sort()).toEqual(all.slice(5).map((q) => q.text).sort());
    expect(host.textContent).toContain("Every question, answered right");
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("opens on a question that is not done, every time", async () => {
    const all = Array.from({ length: 6 }, () => fullQuestion());
    bankOf(...all);
    updateProgress({ ...EMPTY_PROGRESS, completed: all.slice(1).map((q) => q.id) });
    for (let i = 0; i < 10; i++) {
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await mountPlay();
      expect(heading()).toBe(all[0]!.text);
    }
  });

  it("plays the same questions offline as online", async () => {
    const all = Array.from({ length: 5 }, () => fullQuestion());
    bankOf(...all);
    updateProgress({ ...EMPTY_PROGRESS, completed: [all[0]!.id, all[1]!.id] });
    setOnline(false);
    await mountPlay();
    const offlineShown = await playOut();
    setOnline(true);
    expect([...offlineShown].sort()).toEqual(all.slice(2).map((q) => q.text).sort());
    expect(host.textContent).toContain("Every question, answered right");
  });

  it("is complete, not empty, when everything is done", async () => {
    const all = [fullQuestion(), fullQuestion()];
    bankOf(...all);
    updateProgress({ ...EMPTY_PROGRESS, completed: all.map((q) => q.id) });
    await mountPlay();
    expect(host.textContent).toContain("Every question, answered right");
    expect(host.textContent).toContain("see your done list");
  });

  it("stays inside the category filter", async () => {
    const concepts = fullQuestion();
    const history = fullQuestion({ category: "history" });
    bankOf(concepts, history);
    window.localStorage.setItem("endless-ai:filter:v1", JSON.stringify(["history"]));
    await mountPlay();
    expect(heading()).toBe(history.text);
  });

  it("keeps the question on screen when the player leaves and comes back after answering it", async () => {
    const all = [fullQuestion(), fullQuestion(), fullQuestion()];
    bankOf(...all);
    await mountPlay();
    const first = heading();
    await click("Right option"); // now in the done list
    expect(readProgress().completed).toHaveLength(1);
    // Client-side navigation away and back remounts the page.
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await mountPlay();
    expect(heading()).toBe(first);
    expect(host.textContent).toContain("correct");
  });

  it("merges a signed-in player's server done list, waits for it online, and not offline", async () => {
    const all = [fullQuestion(), fullQuestion(), fullQuestion()];
    bankOf(...all);
    mocks.auth.isAuthenticated = true;
    // Online and still waiting for the list: nothing is drawn yet.
    await mountPlay();
    expect(host.querySelector("h1")).toBeNull();
    // Offline it does not wait for a query that would never settle.
    setOnline(false);
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    clearQuizSession(); // each mount below is a fresh page load
    await mountPlay();
    expect(host.querySelector("h1")).not.toBeNull();
    setOnline(true);
    // The server's list, once known, is excluded like the local one.
    mocks.serverCompleted = [all[0]!.id, all[1]!.id];
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    clearQuizSession(); // each mount below is a fresh page load
    await mountPlay();
    expect(heading()).toBe(all[2]!.text);
  });
});

describe("a signed-in player is not started on a server-done question (#67)", () => {
  it("waits for auth to settle, then draws outside the server's done list", async () => {
    const all = [fullQuestion(), fullQuestion(), fullQuestion()];
    bankOf(...all);
    mocks.auth.isLoading = true; // is there an account yet? not known
    await mountPlay();
    expect(host.querySelector("h1")).toBeNull();
    // Auth settles as signed in, and the server's list arrives.
    mocks.auth.isLoading = false;
    mocks.auth.isAuthenticated = true;
    mocks.serverCompleted = [all[0]!.id, all[1]!.id];
    await mountPlay();
    expect(heading()).toBe(all[2]!.text);
  });

  it("starts a guest as soon as auth settles as signed out", async () => {
    const q = fullQuestion();
    bankOf(q);
    mocks.auth.isLoading = true;
    await mountPlay();
    expect(host.querySelector("h1")).toBeNull();
    mocks.auth.isLoading = false;
    await mountPlay();
    expect(heading()).toBe(q.text);
  });

  it("does not wait for auth offline, where it would never settle", async () => {
    const q = fullQuestion();
    bankOf(q);
    mocks.auth.isLoading = true;
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
    await mountPlay();
    expect(heading()).toBe(q.text);
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
  });
});

describe("storage that cannot be trusted (#67)", () => {
  it.each([
    ["not JSON", "{{ not json"],
    ["not an object", "42"],
    ["wrong field types", JSON.stringify({ rating: "high", answered: "x", completed: "oops", recent: 5 })],
    ["a done list of junk", JSON.stringify({ completed: [1, null, {}, "con-x"] })],
  ])("plays through corrupt progress (%s)", async (_name, raw) => {
    const q = fullQuestion();
    bankOf(q);
    window.localStorage.setItem("endless-ai:progress:v1", raw);
    // Re-read the way a fresh page load would.
    updateProgress(readProgress());
    await mountPlay();
    expect(heading()).toBe(q.text);
    await click("Right option");
    expect(host.textContent).toContain("correct");
    expect(Number.isFinite(readProgress().rating)).toBe(true);
    expect(readProgress().completed).toContain(q.id);
  });

  it("ignores and removes a draw cache an older build left, even a poisoned one", async () => {
    const q = fullQuestion();
    bankOf(q);
    const stale = { ...q, text: "Stale cached text?", answer: "Wrong option" };
    window.localStorage.setItem("endless-ai:draw-cache:v1:all", JSON.stringify({ questions: [stale], at: 1 }));
    window.localStorage.setItem("endless-ai:draw-cache:v1:history", "{{ corrupt");
    await mountPlay();
    // The bank's copy is what is played and graded, never the stale cache.
    expect(heading()).toBe(q.text);
    await click("Right option");
    expect(host.textContent).toContain("correct");
    expect(window.localStorage.getItem("endless-ai:draw-cache:v1:all")).toBeNull();
    expect(window.localStorage.getItem("endless-ai:draw-cache:v1:history")).toBeNull();
  });

  it("does not leave the player on an empty quiz when the stored filter names a removed category", async () => {
    const q = fullQuestion();
    bankOf(q);
    window.localStorage.setItem("endless-ai:filter:v1", JSON.stringify(["tech", "no-such-category"]));
    await mountPlay();
    expect(heading()).toBe(q.text);
    expect(host.textContent).not.toContain("Nothing in these categories");
  });

  it("keeps the live categories of a partly stale filter", async () => {
    const concepts = fullQuestion();
    const history = fullQuestion({ category: "history" });
    bankOf(concepts, history);
    window.localStorage.setItem("endless-ai:filter:v1", JSON.stringify(["tech", "history"]));
    await mountPlay();
    expect(heading()).toBe(history.text);
  });
});

describe("the bank will not load (#91)", () => {
  it("says the questions could not load, offers Retry, and then plays", async () => {
    const q = fullQuestion();
    mocks.loadBank.mockResolvedValue(null);
    await mountPlay();
    expect(host.textContent).toContain("Couldn’t load the questions");
    expect(host.textContent).not.toContain("Nothing in these categories");
    expect(host.textContent).not.toContain("npx convex dev");
    expect(heading()).not.toBe(q.text);

    bankOf(q);
    mocks.loadedBank.mockReturnValue(null);
    await click("retry");
    expect(heading()).toBe(q.text);
    await click("Right option");
    expect(host.textContent).toContain("correct");
  });

  it("says there is nothing saved when offline with no bank", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    window.dispatchEvent(new Event("offline"));
    await mountPlay();
    expect(host.textContent).toContain("Nothing saved here yet");
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
  });

  it("names an empty filter instead of the developer setup", async () => {
    bankOf(fullQuestion());
    window.localStorage.setItem("endless-ai:filter:v1", JSON.stringify(["history"]));
    await mountPlay();
    expect(host.textContent).toContain("Nothing in these categories yet");
    expect(host.textContent).not.toContain("npx convex dev");
  });

  it("calls an empty category empty even when the player has progress in other categories", async () => {
    const done = fullQuestion();
    bankOf(done);
    updateProgress({ ...EMPTY_PROGRESS, completed: [done.id] });
    window.localStorage.setItem("endless-ai:filter:v1", JSON.stringify(["history"]));
    await mountPlay();
    expect(host.textContent).toContain("Nothing in these categories yet");
    expect(host.textContent).not.toContain("Every question, answered right");
    expect(host.textContent).toContain("pick other categories");
  });

  it("calls a finished category complete when the done list is only on the server", async () => {
    const all = [fullQuestion(), fullQuestion()];
    bankOf(...all);
    mocks.auth.isAuthenticated = true;
    mocks.serverCompleted = all.map((q) => q.id);
    await mountPlay();
    expect(host.textContent).toContain("Every question, answered right");
    expect(host.textContent).toContain("see your done list");
    expect(host.textContent).not.toContain("Nothing in these categories");
  });

  it("calls a finished filter complete even when other categories hold the progress", async () => {
    const history = fullQuestion({ category: "history" });
    const concepts = fullQuestion();
    bankOf(history, concepts);
    updateProgress({ ...EMPTY_PROGRESS, completed: [history.id] });
    window.localStorage.setItem("endless-ai:filter:v1", JSON.stringify(["history"]));
    await mountPlay();
    expect(host.textContent).toContain("Every question, answered right");
  });
});

describe("first paint", () => {
  it("shows the first question as soon as the bank lands, with no draw to wait for", async () => {
    vi.useFakeTimers();
    const q = fullQuestion();
    const bank = bankOf(q);
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockImplementation(
      () => new Promise((resolve) => { setTimeout(() => resolve(bank), 300); }),
    );
    await mountPlay();
    expect(heading()).not.toBe(q.text);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(heading()).toBe(q.text);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});

describe("option order (#54)", () => {
  const STORED = ["Alpha", "Bravo", "Charlie", "Delta"] as [string, string, string, string];
  const question = (): Question => ({
    id: `con-${++sequence}`, text: "Which one?", options: STORED, answer: "Charlie",
    explanation: "Because.", source: { kind: "none" }, category: "concepts",
    difficulty: 2, tags: [], answerAliases: [], status: "published", addedAt: "2026-01-01",
  });
  const labels = () =>
    [...host.querySelectorAll("main ul button")].map((b) => b.querySelector("span")!.textContent);
  const mount = (q: Question) =>
    act(async () => { root.render(createElement(Quiz, {
      bank: [q], initial: q, categories: new Set<Question["category"]>(),
    })); });
  const press = (key: string) =>
    act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key })); });

  it("shows a permutation of the stored options and keeps it through the reveal", async () => {
    const q = question();
    await mount(q);
    const before = labels();
    expect([...before].sort()).toEqual([...STORED].sort());
    await click(before.find((label) => label !== "Charlie")!);
    expect(host.textContent).toContain("not quite");
    expect(labels()).toEqual(before);
  });

  it("restores the same order after a reload (a fresh mount, same session)", async () => {
    const q = question();
    await mount(q);
    const first = labels();
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await mount(q);
    expect(labels()).toEqual(first);
  });

  it("varies the order between sessions", async () => {
    const orders = new Set<string>();
    for (let i = 0; i < 12; i++) {
      window.sessionStorage.clear();
      await mount(question());
      orders.add(labels().join("|"));
      await act(async () => { root.unmount(); });
      root = createRoot(host);
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it("maps 1-4 and A-D to the displayed order and grades by text", async () => {
    for (const [key, slot] of [["1", 0], ["2", 1], ["c", 2], ["D", 3]] as const) {
      window.sessionStorage.clear();
      mocks.reveal.mockReset();
      const q = question();
      await mount(q);
      const shown = labels();
      await press(key);
      expect(host.textContent).toContain(shown[slot] === "Charlie" ? "correct" : "not quite");
      const letters = [...host.querySelectorAll("main ul button kbd")].map((k) => k.textContent);
      expect(letters).toEqual(["A", "B", "C", "D"]);
      await act(async () => { root.unmount(); });
      root = createRoot(host);
    }
  });
});
