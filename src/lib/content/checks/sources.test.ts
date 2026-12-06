import { describe, expect, it, vi } from "vitest";

import { question } from "./fixtures";
import { checkUrlSource } from "./sources";

const url = question({ source: { kind: "url", url: "https://example.test/a", label: "Example" } });

describe("checkUrlSource", () => {
  it("passes a source that answers", async () => {
    expect(await checkUrlSource(url, async () => ({ ok: true, status: 200 }))).toEqual([]);
  });

  it("reports an HTTP failure as final, without retrying", async () => {
    const head = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    expect(await checkUrlSource(url, head)).toMatchObject([
      { level: "error", rule: "dead-source", message: "https://example.test/a returned 404" },
    ]);
    expect(head).toHaveBeenCalledTimes(1);
  });

  it("retries once on a network error, then reports it", async () => {
    const head = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    const [finding] = await checkUrlSource(url, head);
    expect(finding!.message).toBe("https://example.test/a is unreachable: ECONNRESET");
    expect(head).toHaveBeenCalledTimes(2);
  });

  it("recovers when the retry succeeds", async () => {
    const head = vi.fn().mockRejectedValueOnce(new Error("blip")).mockResolvedValue({ ok: true, status: 200 });
    expect(await checkUrlSource(url, head)).toEqual([]);
  });

  it("skips Wikipedia and unsourced questions", async () => {
    const head = vi.fn();
    expect(await checkUrlSource(question(), head)).toEqual([]);
    expect(await checkUrlSource(question({ source: { kind: "none" } }), head)).toEqual([]);
    expect(head).not.toHaveBeenCalled();
  });
});
