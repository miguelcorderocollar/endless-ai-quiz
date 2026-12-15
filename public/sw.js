/**
 * Service worker: the app shell and the versioned bank, nothing else.
 *
 * The quiz is already offline-tolerant without us. `bankCache.ts` persists the
 * drawn page and the published list to localStorage, and `QuizFromConvex`
 * paints that snapshot on a cold start and swallows the draw failure when the
 * network is gone. So the only missing piece to make an installed app launch
 * on a plane is the HTML plus the JS chunks it points at. That is exactly what
 * this file caches, and nothing else.
 *
 * The one piece of content it does cache is the versioned bank (`/bank.json`,
 * #105), and only the last copy that parsed as a bank; see `handleBankJson`.
 *
 * What this deliberately does NOT touch, because caching it would corrupt the
 * app rather than help it:
 *
 * - Convex (`*.convex.cloud`) and the auth domain. Cross-origin, so it never
 *   reaches a handler. Queries and mutations stay live-or-fail, and the app's
 *   own fallbacks decide what a failure looks like.
 * - RSC payloads (`?_rsc=`). Next's client-side navigation is versioned
 *   against the bundle that requested it. Serving a stale payload breaks the
 *   router in ways that are very hard to debug, so they go to the network.
 * - Anything non-GET, or carrying a `Range` header.
 *
 * Two caching strategies, chosen by what each URL means:
 *
 * - Documents (navigations): network-first with a short timeout. A cached
 *   Next HTML page pins the exact content-hashed chunk names it was built
 *   with, so serving it while online is how you get a white screen after a
 *   deploy. Network-first means you only ever read stale HTML when you are
 *   actually offline, and the chunks it names are the chunks in the cache.
 * - Static assets under `/_next/static/` (content-hashed chunks and fonts) and
 *   `/icons/`: cache-first. The hash in the filename is the cache key, so a hit
 *   is always correct. Nothing else is cache-first, however it is named: a
 *   `robots.txt`, a `.well-known/*` file or a future JSON route is mutable and
 *   would be served stale forever (#70).
 *
 * Both caches are bounded. Navigations are keyed by pathname, so `/?utm_x=1`
 * and `/` are one entry. The asset cache is pruned on `activate` to what the
 * fresh shell references, and capped at `MAX_ASSET_ENTRIES` between activations,
 * because a deploy that does not touch this file never re-runs `activate`.
 *
 * Known limits, accepted: cache keys include the query string, so if the host
 * ever appends one to asset URLs (Vercel skew protection's `?dpl=`), those
 * requests miss the entries stored without it and go to the network. Lazy
 * chunks (loaded by webpack's runtime, named in no HTML or CSS) are cached when
 * first used, and an activation without a `VERSION` bump can prune one the
 * shell does not mention; it is fetched again on demand.
 *
 * `VERSION` is the cache key. `sw.js` is served from `public/`, so Next does
 * not fingerprint it and a deploy will not retire the old caches on its own.
 * Bump VERSION by hand when the shell needs to be rebuilt from scratch; normal
 * deploys need nothing, because the new SW activates after the old clients
 * close and simply repopulates.
 */

const VERSION = "v6";
const SHELL_CACHE = `endless-ai:shell:${VERSION}`;
const ASSET_CACHE = `endless-ai:assets:${VERSION}`;
const CURRENT_CACHES = [SHELL_CACHE, ASSET_CACHE];

/**
 * The prerendered routes, precached up front. Not just `/`: the manifest's
 * shortcuts point at `/categories` and `/profile`, so a long-press on the home
 * screen icon has to work on a plane, and `npm run build` marks every one of
 * these as static so each is a single cacheable document.
 *
 * Individual `add` calls rather than `addAll`, because one 404 during install
 * would otherwise throw away the whole precache and leave the app with no
 * offline shell at all.
 */
const ROUTES = ["/", "/categories", "/profile"];
// `/bank.json` is the versioned question bank (#17, #105): a stable-URL
// snapshot of the validated content, generated on every build and keyed by a
// content hash. It is precached by name, which is the whole reason it is a
// file instead of hashed chunks.
const BANK_URL = "/bank.json";
const PRECACHE = [...ROUTES, "/manifest.webmanifest", BANK_URL];

/** How long a cold navigation waits on the network before trying the cache. */
const NAV_TIMEOUT_MS = 3000;

/**
 * A ceiling on the asset cache between activations. The current build
 * references a few dozen chunks; once a deploy that leaves this file alone has
 * swapped most of them, the oldest entries (the stale build's) go first.
 */
const MAX_ASSET_ENTRIES = 300;

/** Only reached on a first-ever visit with no network and no cache. */
const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Endless AI</title>
<style>
  html { color-scheme: dark; }
  body {
    margin: 0; min-height: 100dvh; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 12px; padding: 24px;
    background: #0a0b0d; color: #f2efe9;
    font-family: system-ui, -apple-system, sans-serif; text-align: center;
  }
  h1 { font-family: Georgia, serif; font-size: 2rem; font-weight: 400; margin: 0; }
  p { color: #6f7580; font-size: 0.875rem; line-height: 1.6; max-width: 22rem; margin: 0; }
</style>
</head>
<body>
  <h1>Endless <span style="color:#d6ff3f">AI</span></h1>
  <p>You have not played here yet, so there is nothing saved on this device.
     Connect once and the quiz will work offline after that.</p>
</body>
</html>`;

/**
 * The only URLs served cache-first: content-hashed build output, and the icon
 * set. Everything else, `.json` and `.txt` included, is left to the network.
 */
const CACHE_FIRST_PREFIXES = ["/_next/static/", "/icons/"];

function isStaticAsset(url) {
  return CACHE_FIRST_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

/**
 * The shell cache key for a URL: origin and pathname, no query and no hash.
 * `/?utm_source=x`, an auth callback or a `?_rsc=` variant must not each get an
 * entry of their own, and a navigation to one of them falls back to the same
 * cached document as the bare route.
 */
function shellKey(url) {
  return url.origin + url.pathname;
}

/**
 * Fetches with a deadline without aborting the underlying request. Aborting on
 * timeout would also kill a response that was already streaming to the page,
 * truncating a navigation that was about to succeed. Racing instead leaves a
 * request in flight that nobody reads, which is cheap; a half-rendered page is
 * not.
 */
function fetchWithTimeout(request, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([fetch(request), deadline]).finally(() => clearTimeout(timer));
}

function offlineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

/**
 * The cached document for this URL, or the cached `/` for any route we did not
 * precache. Falling back to `/` rather than the offline page is deliberate: a
 * wrong-but-working shell beats a correct dead end, and every route is
 * prerendered so `/` at least boots.
 */
async function cachedDocument(key) {
  const cache = await caches.open(SHELL_CACHE);
  return (await cache.match(key)) ?? (await cache.match("/")) ?? offlineResponse();
}

/**
 * Network-first for a shell file (a document, or the manifest), cached under
 * its pathname. A redirected response is not stored: serving one to a
 * navigation request is an error, and the redirect target has its own entry.
 */
async function handleDocument(request, url) {
  const key = shellKey(url);
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetchWithTimeout(request, NAV_TIMEOUT_MS);
    if (response.ok && !response.redirected) {
      await cache.put(key, response.clone());
    }
    return response;
  } catch {
    // Only a navigation may fall back to a different document. A manifest
    // request answered with HTML would be parsed as a broken manifest.
    if (request.mode === "navigate") return cachedDocument(key);
    return (await cache.match(key)) ?? Response.error();
  }
}

async function handleAsset(event) {
  const request = event.request;
  // Global lookup, not the asset cache alone: precached entries live in the
  // shell cache (`/bank.json` among them), and a hit there is as good as one
  // here. Only same-origin static assets ever reach this function, so the
  // global search cannot surface anything it should not.
  const hit = await caches.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    // The page gets its asset at once. Storing it and trimming the cache (which
    // reads three documents and a stylesheet once the cap is hit) happen after,
    // and a failure in either must never turn a good fetch into a network error.
    const copy = response.clone();
    event.waitUntil(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        await cache.put(request, copy);
        await trimAssetCache(cache);
      })().catch(() => {}),
    );
  }
  return response;
}

/**
 * Drops the oldest entries (`keys()` is insertion order) beyond the cap, but
 * never one the current build still needs. A chunk whose hash survives a
 * deploy (the framework runtime, fonts, the icons) is stored once and so is
 * always the oldest entry; evicting it would leave the cached HTML pointing at
 * a file that is gone, a blank screen on the next offline launch. Only entries
 * nothing references count against the cap.
 */
async function trimAssetCache(cache) {
  const keys = await cache.keys();
  const excess = keys.length - MAX_ASSET_ENTRIES;
  if (excess <= 0) return;
  const needed = await referencedPaths(cache);
  const evictable = keys.filter((key) => {
    const { pathname } = new URL(key.url);
    return !needed.has(pathname) && !pathname.startsWith("/icons/");
  });
  await Promise.all(evictable.slice(0, excess).map((key) => cache.delete(key)));
}

const STATIC_REFERENCE = /\/_next\/static\/[A-Za-z0-9._~%/-]+/g;
const CSS_URL = /url\(\s*["']?([^"')\s]+)["']?\s*\)/g;

/**
 * Every `/_next/static/` path the current shell needs: what the precached
 * documents reference, plus what the cached stylesheets reference in turn
 * (`next/font` ships its font files only through `url(...)` in the CSS).
 */
async function referencedPaths(assets) {
  const shell = await caches.open(SHELL_CACHE);
  const paths = new Set();
  for (const route of ROUTES) {
    const html = await shell.match(route);
    if (!html) continue;
    for (const match of (await html.text()).matchAll(STATIC_REFERENCE)) paths.add(match[0]);
  }
  for (const path of [...paths].filter((p) => p.endsWith(".css"))) {
    const css = await assets.match(new Request(path));
    if (!css) continue;
    for (const match of (await css.text()).matchAll(CSS_URL)) {
      try {
        const { pathname } = new URL(match[1], self.location.origin + path);
        if (pathname.startsWith("/_next/static/")) paths.add(pathname);
      } catch {
        /* an odd `url(...)` is not a reference we can honour; skip it */
      }
    }
  }
  return paths;
}

/**
 * Deletes the build output no current shell references: the chunks of every
 * deploy since the last `VERSION` bump. Only `/_next/static/` entries are
 * candidates; the icons are fixed names, not build output.
 */
async function pruneAssetCache(cache) {
  const needed = await referencedPaths(cache);
  const keys = await cache.keys();
  await Promise.all(
    keys
      .filter((key) => {
        const { pathname } = new URL(key.url);
        return pathname.startsWith("/_next/static/") && !needed.has(pathname);
      })
      .map((key) => cache.delete(key)),
  );
}

/**
 * The versioned bank (#105). Its content changes without the shell changing,
 * so it gets its own rule: stale-while-revalidate, keeping only a good bank.
 *
 * - A cached copy is answered at once, so a launch never waits on the network
 *   and a reload with the network cut still plays.
 * - In the same request the network copy is fetched and, only if it parses as
 *   a bank (a `version`, a `generatedAt`, and a non-empty `questions` array whose
 *   length equals its `count`),
 *   replaces the cached one. A half-deployed or error page never overwrites the
 *   last good bank. The page keeps the bank it loaded for the whole session, so
 *   the newer version is what the next launch plays.
 * - With nothing cached, the network answer is returned as is, and a device
 *   that never cached it gets a network error the client handles as no bank.
 */
async function isGoodBank(response) {
  if (!response.ok) return false;
  try {
    const bank = await response.clone().json();
    return (
      typeof bank.version === "string" &&
      typeof bank.generatedAt === "string" &&
      Array.isArray(bank.questions) &&
      bank.questions.length > 0 &&
      // A truncated but well-formed bank would otherwise shrink the cache.
      bank.count === bank.questions.length
    );
  } catch {
    return false;
  }
}

async function refreshBank(cache, request, timeoutMs) {
  // With a cached copy already answered, the refresh runs in the background and
  // may take as long as the link needs: a ~1 MB bank on a slow connection must
  // still land. Only the nothing-cached path, where the page is waiting, races
  // the timeout.
  const response = timeoutMs ? await fetchWithTimeout(request, timeoutMs) : await fetch(request);
  if (await isGoodBank(response)) await cache.put(BANK_URL, response.clone());
  return response;
}

async function handleBankJson(event) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(BANK_URL);
  if (hit) {
    event.waitUntil(refreshBank(cache, event.request, 0).catch(() => {}));
    return hit;
  }
  try {
    return await refreshBank(cache, event.request, NAV_TIMEOUT_MS);
  } catch {
    return Response.error();
  }
}

/**
 * Warms the asset cache from the precached HTML.
 *
 * Without this there is a one-visit hole. The worker installs and precaches
 * the routes, then claims the page it was registered from — but that page
 * fetched its chunks *before* it was controlled, so those requests never passed
 * through the cache. (This runs before the claim, so the first controlled page
 * cannot race the warm-up and prune.) Go offline on the next launch and the HTML loads from
 * cache while every script 404s, which is worse than having no worker at all.
 *
 * So the activation step reads each shell we just precached, pulls out the
 * `/_next/static/...` URLs it references (scripts, styles, and the font files
 * `next/font` preloads, which are also under that prefix), and fetches them
 * into the asset cache itself. Every route, because each prerendered document
 * pulls in its own page chunk.
 *
 * Returns false when there was nothing to read (an install that cached no
 * HTML), so the caller never prunes against an empty reference list.
 */
async function warmAssetCache() {
  const shell = await caches.open(SHELL_CACHE);
  const assets = await caches.open(ASSET_CACHE);

  const urls = new Set();
  for (const route of ROUTES) {
    const html = await shell.match(route);
    if (!html) continue;
    for (const match of (await html.text()).matchAll(STATIC_REFERENCE)) {
      urls.add(match[0]);
    }
  }
  if (urls.size === 0) return false;

  await Promise.all(
    [...urls].map(async (path) => {
      const request = new Request(path, { credentials: "same-origin" });
      if (await assets.match(request)) return;
      try {
        // Any cache first (the previous version's, still present while this
        // runs): a hashed chunk is the same bytes wherever it is stored, and
        // an upgrade applied offline has no network to fall back on.
        const stored = await caches.match(request);
        if (stored) {
          await assets.put(request, stored);
          return;
        }
        const response = await fetch(request);
        if (response.ok) await assets.put(request, response);
      } catch {
        /* one missing chunk should not abandon the rest */
      }
    }),
  );
  return true;
}

/**
 * An upgrade must not lose what the old shell cache holds and the new one
 * lacks, because `activate` is about to delete the old one. `install` precaches
 * with a plain `add` per URL, so one flaky 5xx leaves a route out of the new
 * shell; a route is copied across when missing. The bank is stricter: `add`
 * keeps any 200, so a half-deployed bank can sit in the new shell, and the old
 * bank replaces it unless the new one passes `isGoodBank`.
 */
async function carryShellForward(names) {
  const shell = await caches.open(SHELL_CACHE);
  const previous = names.filter(
    (name) => name.startsWith("endless-ai:shell:") && name !== SHELL_CACHE,
  );
  for (const url of PRECACHE) {
    const current = await shell.match(url);
    const wanted = url === BANK_URL ? (r) => isGoodBank(r) : () => true;
    if (current && (await wanted(current))) continue;
    for (const name of previous) {
      const old = await (await caches.open(name)).match(url);
      if (old && (await wanted(old))) {
        await shell.put(url, old);
        break;
      }
    }
  }
}

/** One step's failure must not skip the rest; the caller reads `ok`. */
async function attempt(step) {
  try {
    return { ok: true, value: await step() };
  } catch {
    return { ok: false, value: undefined };
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {})));
      // Warm now, while there is a network: an upgrade can be applied later with
      // none (a reload tapped on the update prompt, offline), and the new
      // shell's chunks must be in the cache by then. Activation repeats it for
      // whatever is still missing.
      await attempt(warmAssetCache);
      // No skipWaiting. Letting the waiting worker sit until the last old tab
      // closes means a deploy swaps the whole shell at once. Taking over
      // mid-session would leave a page running the previous bundle while its
      // router fetched next-build RSC payloads from the new one.
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      // Every step runs even when another fails. Failing safe means the old
      // caches are kept: they are deleted only once the new shell is complete
      // (carried forward, chunks warmed), because a player who applies an
      // update offline must not be left with cached HTML and no chunks. A kept
      // cache is harmless; the next successful activation removes it.
      const carried = await attempt(() => carryShellForward(names));
      const warmed = await attempt(warmAssetCache);
      if (warmed.ok && warmed.value) {
        await attempt(async () => pruneAssetCache(await caches.open(ASSET_CACHE)));
      }
      if (carried.ok && warmed.ok && warmed.value) {
        await attempt(() =>
          Promise.all(
            names
              .filter((name) => name.startsWith("endless-ai:") && !CURRENT_CACHES.includes(name))
              .map((name) => caches.delete(name)),
          ),
        );
      }
      // Claim last: once the page is controlled its own requests start landing
      // in the asset cache, and a prune running beside them could delete a
      // chunk that was just stored.
      await attempt(() => self.clients.claim());
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  // Convex, the auth domain, anything third-party: not ours to serve stale.
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(handleDocument(request, url));
    return;
  }
  if (url.pathname === BANK_URL) {
    event.respondWith(handleBankJson(event));
    return;
  }
  if (isStaticAsset(url)) {
    event.respondWith(handleAsset(event));
  }
  // Anything else falls through to the browser's default handling: network,
  // no cache, no interference.
});

/**
 * Taking over mid-session is refused by default (see the install note), so
 * the page has to ask for it. The only sender is the update prompt's apply
 * button, after the player has been told a reload is coming.
 */
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
