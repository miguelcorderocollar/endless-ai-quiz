// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { Quiz } from "./Quiz";
import type { Question } from "@/lib/questions/schema";
import { QuizFromConvex } from "./QuizFromConvex";
import { EMPTY_PROGRESS, readProgress, updateProgress } from "@/lib/progress";
import { encodeQuestion, lazyQuestion } from "@/lib/questions/bankCodec";
import type { LoadedBank } from "@/lib/questions/fallback";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), reveal: vi.fn(), record: vi.fn(), fallback: vi.fn(),
  loadBank: vi.fn(), loadedBank: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useConvex: () => client,
  useConvexAuth: () => ({ isAuthenticated: false }),
  useQuery: () => undefined,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "answers:reveal" ? mocks.reveal : mocks.record,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("./InstallPrompt", () => ({ InstallBanner: () => null }));
vi.mock("./SyncStatus", () => ({ SyncStatus: () => null }));
vi.mock("./UpdatePrompt", () => ({ UpdatePrompt: () => null }));
vi.mock("@/lib/questions/fallback", () => ({
  loadFallbackBank: mocks.fallback, loadBank: mocks.loadBank, loadedBank: mocks.loadedBank,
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
/** A loaded `bank.json` holding the row's question, answer "Right option", as keyed rows. */
function bankWith(row: { questionId: string; text: string; options: string[]; category: string; difficulty: number; addedAt: string }) {
  const full: Question = {
    id: row.questionId, text: row.text, options: row.options as Question["options"],
    answer: "Right option", explanation: "Bank explanation", source: { kind: "none" },
    category: row.category as Question["category"], difficulty: row.difficulty, tags: [],
    answerAliases: [], status: "published", addedAt: row.addedAt,
  };
  const keyed = encodeQuestion(full);
  const bank: LoadedBank = {
    version: "v", generatedAt: "2026-01-01T00:00:00Z", questions: [lazyQuestion(keyed)], rows: [keyed],
  };
  mocks.loadedBank.mockReturnValue(bank);
  mocks.loadBank.mockResolvedValue(bank);
  return bank;
}
async function draw() {
  // Unique ids prevent the intentionally persistent quiz session from restoring another test.
  const row = {
    questionId: `con-${++sequence}`, text: `Online question ${sequence}?`,
    options: ["Wrong option", "Right option", "Third option", "Fourth option"],
    category: "concepts", difficulty: 2, tags: [], addedAt: "2026-01-01",
  };
  mocks.query.mockResolvedValueOnce([row]);
  bankWith(row);
  await act(async () => { root.render(createElement(QuizFromConvex)); });
  expect(getFunctionName(mocks.query.mock.calls[0]![0])).toBe("questions:drawForPlay");
  expect(host.querySelector("h1")?.textContent).toBe(row.text);
  expect(host.textContent).not.toContain("Server explanation");
  const cache = window.localStorage.getItem("endless-ai:draw-cache:v1:all");
  expect(JSON.parse(cache!).questions[0].answer).toBe("");
  return row;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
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
  } });
  const session = new Map<string, string>();
  Object.defineProperty(window, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => { session.set(key, value); },
    removeItem: (key: string) => { session.delete(key); },
    clear: () => session.clear(),
  } });
  updateProgress({ ...EMPTY_PROGRESS });
  mocks.fallback.mockResolvedValue([]);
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

describe("online web draw, graded on the device (#91)", () => {
  it("renders the verdict in the click itself: no reveal call, no checking state", async () => {
    const row = await draw();
    // act() flushes effects, not awaited work: the verdict must already be there
    // when a synchronous click returns.
    await act(async () => { button("Wrong option").click(); });
    expect(mocks.reveal).not.toHaveBeenCalled();
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.textContent).not.toMatch(/checking/i);
    expect(host.textContent).toContain("not quite");
    expect(host.textContent).toContain("Bank explanation");
    expect(button("next")).toBeTruthy();
    expect(readProgress().answered).toBe(1);
    expect(readProgress().correct).toBe(0);
    expect(row.questionId).toMatch(/^con-/);
  });

  it("grades a right pick from the bank row's key", async () => {
    await draw();
    await click("Right option");
    expect(host.textContent).toContain("correct");
    expect(host.textContent).not.toContain("not quite");
    expect(readProgress().correct).toBe(1);
  });

  it("paints the verdict synchronously when the bank is already loaded", async () => {
    await draw();
    act(() => { button("Wrong option").click(); });
    expect(host.textContent).toContain("not quite");
  });

  it("holds a pick that beats the bank load, silently, then grades it", async () => {
    let finish!: (bank: LoadedBank) => void;
    const row = await draw();
    const bank = mocks.loadedBank();
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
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
    expect(row.questionId).toMatch(/^con-/);
  });

  it("ends a held pick in the skip path when the bank never arrives", async () => {
    const row = await draw();
    // `loadBank` is bounded (BANK_TIMEOUT_MS) and reports a timeout as null.
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockResolvedValue(null);
    await click("Wrong option");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Try again or skip");
    expect(button("Wrong option").getAttribute("aria-busy")).toBeNull();
    expect(button("Wrong option").disabled).toBe(false);
    expect(readProgress().answered).toBe(0);
    expect(row.questionId).toMatch(/^con-/);
  });

  it("drops a held pick whose screen is gone before the bank arrives", async () => {
    let finish!: (bank: LoadedBank) => void;
    await draw();
    const bank = mocks.loadedBank();
    mocks.loadedBank.mockReturnValue(null);
    mocks.loadBank.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await click("Wrong option");
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { finish(bank); });
    expect(readProgress().answered).toBe(0);
    expect(window.localStorage.getItem("endless-ai:answer-outbox:v1")).toBeNull();
  });

  it("allows skipping a question the bank has no row for", async () => {
    const row = await draw();
    const next = { ...row, questionId: `con-${++sequence}`, text: "Next online question?" };
    mocks.query.mockResolvedValueOnce([next]);
    // The next question is in the bank the draw filtered against; by click time
    // the pick's own lookup finds nothing (the last-resort path).
    const held = mocks.loadedBank();
    const extra = bankWith(next);
    held.rows.push(...extra.rows); held.questions.push(...extra.questions);
    mocks.loadedBank.mockReturnValue({ ...held, rows: [], questions: [] });
    await click("Wrong option");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Try again or skip");
    expect(host.querySelector('[role="status"]')).toBeNull();
    await click("skip this question");
    expect(host.querySelector("h1")?.textContent).toBe(next.text);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(readProgress().answered).toBe(0);
    expect(mocks.query.mock.calls[1]![1].excludeIds).toContain(row.questionId);
  });

  it("allows skipping when the bank has different text", async () => {
    const question: Question = {
      id: `con-${++sequence}`, text: "Cached text?", options: ["a", "b", "c", "d"],
      answer: "", explanation: "", source: { kind: "none" }, category: "concepts",
      difficulty: 2, tags: [], answerAliases: [], status: "published", addedAt: "2026-01-01",
    };
    const next = { ...question, id: `con-${++sequence}`, text: "Next cached question?" };
    const keyed = encodeQuestion({ ...question, text: "Changed bundled text?", answer: "a", explanation: "x" });
    mocks.loadedBank.mockReturnValue({
      version: "v", generatedAt: "2026-01-01T00:00:00Z", questions: [lazyQuestion(keyed)], rows: [keyed],
    });
    await act(async () => { root.render(createElement(Quiz, {
      bank: [question, next], initial: question, categories: new Set<Question["category"]>(), onNeedMore: async () => [],
    })); });
    await click("a");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click("skip this question");
    expect(host.querySelector("h1")?.textContent).toBe(next.text);
    expect(readProgress().answered).toBe(0);
    expect(mocks.reveal).not.toHaveBeenCalled();
  });
});

describe("a bank older than the draw (#91)", () => {
  const rowFor = (n: number) => ({
    questionId: `con-${n}`, text: `Online question ${n}?`,
    options: ["Wrong option", "Right option", "Third option", "Fourth option"],
    category: "concepts", difficulty: 2, tags: [], addedAt: "2026-01-01",
  });

  it("never shows a drawn question the local bank cannot grade, and keeps playing", async () => {
    const known = rowFor(++sequence);
    const ahead = rowFor(++sequence); // published after this device's bank
    const reworded = { ...rowFor(++sequence), text: "Reworded since?" };
    const longer = { ...rowFor(++sequence), options: ["Wrong option", "Right option", "Third option", "Fourth option", "Fifth"] };
    const bank = bankWith(known);
    const withRows = (...rows: ReturnType<typeof rowFor>[]) => {
      for (const r of rows) {
        const base = bankWith(r);
        bank.rows.push(...base.rows); bank.questions.push(...base.questions);
      }
    };
    // The bank holds the old wording of `reworded` and the 4-option `longer`.
    withRows({ ...reworded, text: "Original wording?" }, { ...longer, options: longer.options.slice(0, 4) });
    mocks.loadedBank.mockReturnValue(bank);
    mocks.loadBank.mockResolvedValue(bank);
    mocks.query.mockResolvedValueOnce([ahead, reworded, longer, known]);
    await act(async () => { root.render(createElement(QuizFromConvex)); });
    expect(host.querySelector("h1")?.textContent).toBe(known.text);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await click("Right option");
    expect(host.textContent).toContain("correct");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    // The cached draw holds only what can be played.
    const cached = JSON.parse(window.localStorage.getItem("endless-ai:draw-cache:v1:all")!);
    expect(cached.questions.map((q: { id: string }) => q.id)).toEqual([known.questionId]);
    expect(mocks.reveal).not.toHaveBeenCalled();
  });

  it("draws another page when a whole page is ahead of the bank, and excludes what it dropped", async () => {
    const ahead = rowFor(++sequence);
    const known = rowFor(++sequence);
    bankWith(known);
    mocks.query.mockResolvedValueOnce([ahead]).mockResolvedValueOnce([known]);
    await act(async () => { root.render(createElement(QuizFromConvex)); });
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.query.mock.calls[1]![1].excludeIds).toContain(ahead.questionId);
    expect(host.querySelector("h1")?.textContent).toBe(known.text);
  });

  it("filters top-ups too, and ends the run when only questions ahead of the bank remain", async () => {
    const first = rowFor(++sequence);
    const ahead = rowFor(++sequence);
    bankWith(first);
    mocks.query.mockResolvedValueOnce([first]).mockResolvedValue([ahead]);
    await act(async () => { root.render(createElement(QuizFromConvex)); });
    await click("Right option");
    await click("next");
    expect(host.textContent).toContain("Every question, answered right");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("the bank will not load (#91)", () => {
  const rowFor = (n: number) => ({
    questionId: `con-${n}`, text: `Online question ${n}?`,
    options: ["Wrong option", "Right option", "Third option", "Fourth option"],
    category: "concepts", difficulty: 2, tags: [], addedAt: "2026-01-01",
  });

  it("says the questions could not load, offers Retry, and does not page the draw for nothing", async () => {
    const row = rowFor(++sequence);
    mocks.query.mockResolvedValue([row]);
    mocks.loadBank.mockResolvedValue(null);
    await act(async () => { root.render(createElement(QuizFromConvex)); });
    expect(host.textContent).toContain("Couldn’t load the questions");
    expect(host.textContent).not.toContain("Nothing published yet");
    expect(host.textContent).not.toContain("npx convex dev");
    expect(host.querySelector("h1")?.textContent).not.toBe(row.text);
    // One page in flight beside the bank load, thrown away; never a 3-page loop.
    expect(mocks.query.mock.calls.length).toBeLessThanOrEqual(1);

    // Retry reloads the bank and plays.
    bankWith(row);
    mocks.loadedBank.mockReturnValue(null);
    await click("retry");
    expect(host.querySelector("h1")?.textContent).toBe(row.text);
    await click("Right option");
    expect(host.textContent).toContain("correct");
  });

  it("does not draw a top-up without a bank", async () => {
    const row = rowFor(++sequence);
    bankWith(row);
    mocks.query.mockResolvedValueOnce([row]);
    await act(async () => { root.render(createElement(QuizFromConvex)); });
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(host.querySelector("h1")?.textContent).toBe(row.text);
  });
});

describe("first paint waits for the slower of draw and bank, not both (#91)", () => {
  it("shows the first question when the slower one lands", async () => {
    vi.useFakeTimers();
    const row = {
      questionId: `con-${++sequence}`, text: `Online question ${sequence}?`,
      options: ["Wrong option", "Right option", "Third option", "Fourth option"],
      category: "concepts", difficulty: 2, tags: [], addedAt: "2026-01-01",
    };
    const bank = bankWith(row);
    mocks.loadedBank.mockReturnValue(null);
    const after = (ms: number, value: unknown) =>
      new Promise((resolve) => { setTimeout(() => resolve(value), ms); });
    mocks.loadBank.mockImplementation(() => after(300, bank));
    mocks.query.mockImplementation(() => after(300, [row]));
    await act(async () => { root.render(createElement(QuizFromConvex)); });
    let shownAt = -1;
    for (let t = 0; t <= 900 && shownAt < 0; t += 50) {
      if (host.querySelector("h1")?.textContent === row.text) shownAt = t;
      else await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    }
    console.log(`first question after ${shownAt} ms (draw 300 ms, bank 300 ms)`);
    expect(shownAt).toBeGreaterThan(0);
    // Sequential would be 600 ms.
    expect(shownAt).toBeLessThanOrEqual(350);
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
      bank: [q], initial: q, categories: new Set<Question["category"]>(), onNeedMore: async () => [],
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
