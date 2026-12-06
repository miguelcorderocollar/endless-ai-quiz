import { describe, expect, it } from "vitest";

import { decodeText, encodeText } from "./bankCodec";
import { sha256Hex } from "./sha256";

describe("sha256Hex", () => {
  it("matches the standard test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    // Two blocks, so the padding crosses a block boundary.
    expect(sha256Hex("a".repeat(64))).toBe("ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb");
  });
});

describe("text encoding", () => {
  it.each(["", "a", "ab", "abc", "Café — naïve 😀", "Ελληνικά"])("round-trips %j", (text) => {
    expect(decodeText(encodeText(text))).toBe(text);
  });

  it("rejects what is not base64", () => {
    expect(decodeText("@@@")).toBeNull();
  });
});
