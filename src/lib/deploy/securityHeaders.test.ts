import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, securityHeaders } from "./securityHeaders";

describe("security headers (#71)", () => {
  const prod = securityHeaders(false);
  const value = (key: string) => prod.find((h) => h.key === key)?.value;

  it("sends every header the issue asks for", () => {
    expect(prod.map((h) => h.key)).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "X-Content-Type-Options",
        "Referrer-Policy",
        "Permissions-Policy",
      ]),
    );
    expect(value("X-Content-Type-Options")).toBe("nosniff");
    expect(value("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(value("Permissions-Policy")).toContain("camera=()");
  });

  it("refuses to be framed", () => {
    expect(contentSecurityPolicy(false)).toContain("frame-ancestors 'none'");
    expect(value("X-Frame-Options")).toBe("DENY");
  });

  it("names no other origin, Convex included, and never allows eval in production", () => {
    const csp = contentSecurityPolicy(false);
    expect(csp).not.toMatch(/https?:|\*|convex|wss?:/i);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
  });

  it("loosens only script eval and the hot-reload socket in dev", () => {
    const dev = contentSecurityPolicy(true);
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("connect-src 'self' ws: wss:");
    expect(dev.replace(" 'unsafe-eval'", "").replace(" ws: wss:", "")).toBe(contentSecurityPolicy(false));
  });

  it("is one line with no stray separators, so a header value stays valid", () => {
    for (const dev of [false, true]) {
      const csp = contentSecurityPolicy(dev);
      expect(csp).not.toMatch(/[\r\n]|;;|; $/);
    }
  });
});
