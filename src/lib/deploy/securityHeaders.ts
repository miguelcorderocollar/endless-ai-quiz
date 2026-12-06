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
 *
 * A Vercel preview deployment (`VERCEL_ENV=preview`) also loads the Vercel
 * toolbar and comments from `vercel.live`, which the owner uses to review UI
 * work there. A preview adds the origins Vercel documents for it
 * (https://vercel.com/docs/vercel-toolbar/managing-toolbar) and nothing else;
 * production and local builds never do.
 */

export type Header = { key: string; value: string };

export type PolicyMode = {
  /** `next dev`: adds script eval and the hot-reload socket. */
  dev?: boolean;
  /** A Vercel preview deployment: adds the toolbar's origins. */
  preview?: boolean;
};

/** The origins the Vercel toolbar and comments need, per directive (Vercel's own list). */
const VERCEL_TOOLBAR: Record<string, string[]> = {
  "script-src": ["https://vercel.live"],
  "connect-src": ["https://vercel.live", "wss://ws-us3.pusher.com"],
  "img-src": ["https://vercel.live", "https://vercel.com", "blob:"],
  "frame-src": ["https://vercel.live"],
  "style-src": ["https://vercel.live"],
  "font-src": ["https://vercel.live", "https://assets.vercel.com"],
};

/** The Content-Security-Policy value. */
export function contentSecurityPolicy({ dev = false, preview = false }: PolicyMode = {}): string {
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
  if (preview) {
    for (const [name, origins] of Object.entries(VERCEL_TOOLBAR)) {
      directives[name] = [...(directives[name] ?? ["'self'"]), ...origins];
    }
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/**
 * The mode `next.config.ts` runs in: `next dev`, or a Vercel preview. Anything
 * else, production above all, gets the strict policy.
 */
export function policyMode(env: { NODE_ENV?: string; VERCEL_ENV?: string }): PolicyMode {
  return { dev: env.NODE_ENV === "development", preview: env.VERCEL_ENV === "preview" };
}

export function securityHeaders(mode: PolicyMode = {}): Header[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(mode) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // The quiz needs none of these, so no page and no frame may ask for them.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    // `frame-ancestors` above is the standard; this one covers browsers that predate it.
    { key: "X-Frame-Options", value: "DENY" },
  ];
}
