import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, policyMode, securityHeaders } from "./securityHeaders";

describe("security headers (#71)", () => {
  const prod = securityHeaders();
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
    expect(value("Permissions-Policy")).not.toContain("interest-cohort");
  });

  it("refuses to be framed", () => {
    expect(contentSecurityPolicy()).toContain("frame-ancestors 'none'");
    expect(value("X-Frame-Options")).toBe("DENY");
  });

  it("names no other origin, Convex included, and never allows eval in production", () => {
    const csp = contentSecurityPolicy();
    expect(csp).not.toMatch(/https?:|\*|convex|wss?:|vercel/i);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
  });

  it("loosens only script eval and the hot-reload socket in dev", () => {
    const dev = contentSecurityPolicy({ dev: true });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("connect-src 'self' ws: wss:");
    expect(dev.replace(" 'unsafe-eval'", "").replace(" ws: wss:", "")).toBe(contentSecurityPolicy());
  });

  it("lets a Vercel preview load the toolbar, and only from Vercel's documented origins", () => {
    const preview = contentSecurityPolicy({ preview: true });
    expect(preview).toContain("script-src 'self' 'unsafe-inline' https://vercel.live");
    expect(preview).toContain("connect-src 'self' https://vercel.live wss://ws-us3.pusher.com");
    expect(preview).toContain("frame-src 'self' https://vercel.live");
    expect(preview).toContain("img-src 'self' data: https://vercel.live https://vercel.com blob:");
    expect(preview).toContain("style-src 'self' 'unsafe-inline' https://vercel.live");
    expect(preview).toContain("font-src 'self' https://vercel.live https://assets.vercel.com");
    // Still no eval, no Convex, still unframeable.
    expect(preview).not.toMatch(/unsafe-eval|convex/);
    expect(preview).toContain("frame-ancestors 'none'");
    expect(preview).toContain("object-src 'none'");
    expect(preview).not.toBe(contentSecurityPolicy());
  });

  it("picks the mode from the environment: only a preview or next dev loosens the policy", () => {
    expect(policyMode({ NODE_ENV: "production", VERCEL_ENV: "production" })).toEqual({ dev: false, preview: false });
    expect(policyMode({ NODE_ENV: "production", VERCEL_ENV: "preview" })).toEqual({ dev: false, preview: true });
    expect(policyMode({ NODE_ENV: "production" })).toEqual({ dev: false, preview: false });
    expect(policyMode({ NODE_ENV: "development" })).toEqual({ dev: true, preview: false });
    expect(policyMode({ NODE_ENV: "production", VERCEL_ENV: "development" })).toEqual({ dev: false, preview: false });
    expect(contentSecurityPolicy(policyMode({ NODE_ENV: "production", VERCEL_ENV: "production" }))).toBe(
      contentSecurityPolicy(),
    );
  });

  it("is one line with no stray separators, so a header value stays valid", () => {
    for (const mode of [{}, { dev: true }, { preview: true }, { dev: true, preview: true }]) {
      expect(contentSecurityPolicy(mode)).not.toMatch(/[\r\n]|;;|; $/);
    }
  });
});
