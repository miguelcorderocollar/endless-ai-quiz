import { createServer } from "node:http";
import { afterEach, expect, it, vi } from "vitest";

import { main } from "../../../scripts/publish.mts";

import { readContentBank, publishedOnly } from "./read";
import { questionDigest } from "../questions/digest";
import { checkPublishedBank, diffPublishedBank } from "./publishCheck";

const questions = publishedOnly(readContentBank().questions);
const q = questions[0]!;
const remote = async (question = q) => ({ questionId: question.id, digest: await questionDigest(question) });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("ignores order", async () => {
  const rows = (await Promise.all(questions.map((x) => remote(x)))).reverse();
  expect(await diffPublishedBank(questions, rows)).toEqual({ missing: [], extra: [], changed: [] });
});

it("reports missing, extra and changed publishable content", async () => {
  const other = { ...q, id: "hst-9999" };
  expect(await diffPublishedBank([q, other], [await remote({ ...q, text: "changed" }), await remote({ ...q, id: "hst-9998" })]))
    .toEqual({ missing: ["hst-9999"], extra: ["hst-9998"], changed: [q.id] });
  // Answers are deliberately not fingerprinted.
  expect((await diffPublishedBank([q], [await remote({ ...q, answer: "changed" })])).changed).toEqual([]);
  for (const field of ["text", "category", "difficulty", "explanation", "source", "tags", "addedAt", "options"] as const) {
    const alternative = questions.find((row) => JSON.stringify(row[field]) !== JSON.stringify(q[field]));
    if (!alternative) throw new Error(`No distinct fixture for ${field}`);
    const changed = { ...q, [field]: alternative[field] };
    expect((await diffPublishedBank([q], [await remote(changed)])).changed).toEqual([q.id]);
  }
});

it("rejects duplicate and malformed remote rows", async () => {
  await expect(diffPublishedBank([q], [await remote(), await remote()])).rejects.toThrow("Duplicate");
  await expect(diffPublishedBank([q], [{}])).rejects.toThrow();
  await expect(diffPublishedBank([q], null)).rejects.toThrow();
});

it("uses only an unauthenticated query and fails on HTTP or query errors", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "success", value: [await remote()] })));
  vi.stubGlobal("fetch", fetcher);
  await checkPublishedBank([q], "https://example.invalid");
  expect(fetcher).toHaveBeenCalledWith(new URL("https://example.invalid/api/query"), expect.objectContaining({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "questions:publishedDigest", args: {}, format: "json" }),
  }));
  fetcher.mockResolvedValue(new Response("unavailable", { status: 503 }));
  await expect(checkPublishedBank([q], "https://example.invalid")).rejects.toThrow("HTTP 503");
  fetcher.mockResolvedValue(new Response(JSON.stringify({ status: "error" })));
  await expect(checkPublishedBank([q], "https://example.invalid")).rejects.toThrow("query failed");
});

it("--check warns on drift and fails on a query error without invoking the Convex CLI", async () => {
  let failure = false;
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url!);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(failure ? { status: "error" } : { status: "success", value: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  // Any fall-through to the publish path would call this and fail the test.
  const convexRun = vi.fn(() => {
    throw new Error("the Convex CLI must not run in --check mode");
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("CONVEX_CHECK_URL", `http://127.0.0.1:${port}`);
  try {
    vi.stubEnv("GITHUB_ACTIONS", "");
    expect(await main(["--check"], { convexRun })).toBe(0);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("warning: Published bank drift"));
    vi.stubEnv("GITHUB_ACTIONS", "true");
    expect(await main(["--check"], { convexRun })).toBe(0);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("::warning::Published bank drift:"));
    failure = true;
    await expect(main(["--check"], { convexRun })).rejects.toThrow("query failed");
    expect(requests).toEqual(["/api/query", "/api/query", "/api/query"]);
    expect(convexRun).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    server.close();
  }
});

it("publish rejects an unknown flag before touching Convex", async () => {
  const convexRun = vi.fn();
  await expect(main(["--prdo"], { convexRun })).rejects.toThrow("Unknown option '--prdo'");
  expect(convexRun).not.toHaveBeenCalled();
});
