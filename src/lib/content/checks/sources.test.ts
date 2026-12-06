import { describe, expect, it, vi } from "vitest";

import { question } from "./fixtures";
import { checkUrlSource } from "./sources";

const url = question({ source: { kind: "url", url: "https://example.test/a", label: "Example" } });
const status = (code: number) => ({ ok: code >= 200 && code < 300, status: code });

describe("checkUrlSource", () => {
  it("passes a source that answers HEAD", async () => {
    const probe = vi.fn().mockResolvedValue(status(200));
    expect(await checkUrlSource(url, probe)).toEqual([]);
    expect(probe).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledWith("https://example.test/a", "HEAD");
  });

  it.each([403, 405])("falls back to a GET when HEAD answers %i, and passes if that works", async (code) => {
    const probe = vi.fn().mockResolvedValueOnce(status(code)).mockResolvedValueOnce(status(206));
    expect(await checkUrlSource(url, probe)).toEqual([]);
    expect(probe.mock.calls.map((c) => c[1])).toEqual(["HEAD", "GET"]);
  });

  it("reports a 404 as a dead source, without a GET fallback", async () => {
    const probe = vi.fn().mockResolvedValue(status(404));
    expect(await checkUrlSource(url, probe)).toMatchObject([
      { level: "error", rule: "dead-source", message: "https://example.test/a returned 404" },
    ]);
    expect(probe).toHaveBeenCalledOnce();
  });

  it("reports a GET that 404s after a refused HEAD as dead", async () => {
    const probe = vi.fn().mockResolvedValueOnce(status(405)).mockResolvedValueOnce(status(404));
    expect(await checkUrlSource(url, probe)).toMatchObject([{ level: "error", rule: "dead-source" }]);
  });

  it("warns with its own rule, not `unchecked`, when the site only turns automated requests away", async () => {
    for (const code of [401, 403]) {
      const [finding] = await checkUrlSource(url, async () => status(code));
      expect(finding).toMatchObject({ level: "warn", rule: "bot-wall" });
      expect(finding!.message).toContain("open it in a browser");
    }
  });

  it.each([429, 500, 503])("warns that it could not check on %i, since that says nothing about the page", async (code) => {
    expect(await checkUrlSource(url, async () => status(code))).toMatchObject([{ level: "warn", rule: "unchecked" }]);
  });

  it("warns on a timeout or a network error", async () => {
    const [finding] = await checkUrlSource(url, vi.fn().mockRejectedValue(new Error("The operation was aborted due to timeout")));
    expect(finding).toMatchObject({ level: "warn", rule: "unchecked" });
    expect(finding!.message).toContain("timeout");
  });

  it("errors when the host does not exist", async () => {
    const gone = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    expect(await checkUrlSource(url, vi.fn().mockRejectedValue(gone))).toMatchObject([
      { level: "error", rule: "dead-source", message: "https://example.test/a is unreachable: no such host" },
    ]);
  });

  it("skips Wikipedia and unsourced questions", async () => {
    const probe = vi.fn();
    expect(await checkUrlSource(question(), probe)).toEqual([]);
    expect(await checkUrlSource(question({ source: { kind: "none" } }), probe)).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
  });
});
