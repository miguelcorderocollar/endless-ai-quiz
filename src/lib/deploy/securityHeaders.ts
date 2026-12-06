/**
 * The security headers every response carries (#71), for `headers()` in
 * `next.config.ts`. Pure, so a unit test can pin them and the browser suite can
 * prove the app still runs under them.
 *
 * The web is guest-only (#116) and makes no request to any other origin: the
 * bank is its own `/bank.json`, `next/font` self-hosts the fonts at build time,
 * and a source link is a navigation, which no CSP directive governs. So the
 * policy names no origin at all, Convex included.
 *
 * `script-src` keeps `'unsafe-inline'` because the pages are prerendered and
 * Next writes its bootstrap and flight data into inline `<script>` tags; a
 * nonce would need a dynamic render per request, which would give up the static
 * pages the service worker and the installed app rely on. `'unsafe-eval'` is
 * never in a production policy. `next dev` needs it for React's debugging
 * stacks and a websocket for hot reload, so those two are added in dev only.
 */

export type Header = { key: string; value: string };

/** The Content-Security-Policy value. `dev` loosens it for `next dev` only. */
export function contentSecurityPolicy(dev: boolean): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    // `data:` is the film grain in globals.css, an inline SVG.
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(dev ? ["ws:", "wss:"] : [])],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

export function securityHeaders(dev: boolean): Header[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(dev) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // The quiz needs none of these, so no page and no frame may ask for them.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
    // `frame-ancestors` above is the standard; this one covers browsers that predate it.
    { key: "X-Frame-Options", value: "DENY" },
  ];
}
