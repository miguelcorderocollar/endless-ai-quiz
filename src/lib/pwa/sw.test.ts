import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

import { describe, expect, it } from "vitest";

import manifest from "@/app/manifest";

/**
 * `public/sw.js` is a plain script Next serves verbatim, so it cannot export
 * anything. These tests run the shipped file, unchanged, in a `vm` context with
 * an in-memory `caches`, a scripted `fetch` and a recorder for the listeners it
 * registers. What they pin is the cache policy (#70): what is stored, under
 * which key, what is pruned, and which requests the worker answers at all. The
 * browser wiring (that a real worker installs and a real offline reload plays)
 * is `e2e/pwa.spec.ts` and `e2e/offline.spec.ts`.
 */

const ORIGIN = "https://app.test";
const SOURCE = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");

const SHELL = "endless-ai:shell:";
const ASSETS = "endless-ai:assets:";

function absolute(input: string | { url: string }): string {
  return new URL(typeof input === "string" ? input : input.url, ORIGIN).href;
}

type Fetch = (input: string | { url: string }) => Promise<Response>;

class FakeCache {
  entries = new Map<string, Response>();

  constructor(private readonly fetcher: Fetch) {}

  /** Like the real one: a network failure or a non-2xx rejects. */
  async add(request: string | { url: string }) {
    const response = await this.fetcher(request);
    if (!response.ok) throw new TypeError("bad response");
    await this.put(request, response);
  }

  match(request: string | { url: string }) {
    return Promise.resolve(this.entries.get(absolute(request))?.clone());
  }
  /** Like the real one, a re-stored key moves to the end of the order. */
  put(request: string | { url: string }, response: Response) {
    const key = absolute(request);
    this.entries.delete(key);
    this.entries.set(key, response);
    return Promise.resolve();
  }
  delete(request: string | { url: string }) {
    return Promise.resolve(this.entries.delete(absolute(request)));
  }
  keys() {
    return Promise.resolve([...this.entries.keys()].map((url) => ({ url })));
  }
  paths(): string[] {
    return [...this.entries.keys()].map((url) => {
      const parsed = new URL(url);
      return parsed.pathname + parsed.search;
    });
  }
}

type Listener = (event: Record<string, unknown>) => void;

function html(...chunks: string[]): string {
  return `<!doctype html><html>${chunks.map((c) => `<script src="${c}"></script>`).join("")}</html>`;
}

/** A fresh worker: the real source, a clean cache storage and a scripted network. */
function boot() {
  const stores = new Map<string, FakeCache>();
  const listeners = new Map<string, Listener>();
  const fetched: string[] = [];
  const network = {
    offline: false,
    /** Path to response; anything absent is a 404. */
    routes: new Map<string, () => Response>(),
  };

  const fakeFetch = (input: string | { url: string }) => {
    const url = new URL(absolute(input));
    fetched.push(url.pathname + url.search);
    if (network.offline) return Promise.reject(new TypeError("offline"));
    const make = network.routes.get(url.pathname);
    return Promise.resolve(make ? make() : new Response("not found", { status: 404 }));
  };

  const sandbox: Record<string, unknown> = {
    caches: {
      open: (name: string) => {
        if (!stores.has(name)) stores.set(name, new FakeCache(fakeFetch));
        return Promise.resolve(stores.get(name));
      },
      keys: () => Promise.resolve([...stores.keys()]),
      delete: (name: string) => Promise.resolve(stores.delete(name)),
      async match(request: string | { url: string }) {
        for (const store of stores.values()) {
          const hit = await store.match(request);
          if (hit) return hit;
        }
        return undefined;
      },
    },
    fetch: fakeFetch,
    // Node's `Request` rejects a relative URL; a worker resolves it against its own origin.
    Request: class {
      url: string;
      constructor(input: string) {
        this.url = absolute(input);
      }
    },
    Response,
    Headers,
    URL,
    setTimeout,
    clearTimeout,
    console,
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: Listener) => void listeners.set(type, listener),
      clients: { claim: () => Promise.resolve() },
      skipWaiting: () => {},
    },
  };
  const context = createContext(sandbox);
  runInContext(SOURCE, context);

  const version = runInContext("VERSION", context) as string;
  const cache = (prefix: string) => {
    const name = prefix + version;
    if (!stores.has(name)) stores.set(name, new FakeCache(fakeFetch));
    return stores.get(name)!;
  };

  async function fire(type: string, init: Record<string, unknown> = {}) {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    const event = {
      ...init,
      respondWith: (response: Promise<Response>) => void (answer = response),
      waitUntil: (work: Promise<unknown>) => void waits.push(work),
    };
    listeners.get(type)!(event);
    // `waitUntil` may be called while the `respondWith` promise is pending, as
    // a worker may, so settle the answer first and then everything it queued.
    const response = answer ? await answer : undefined;
    await Promise.all(waits);
    return { handled: answer !== undefined, response };
  }

  const request = (path: string, mode = "no-cors") => ({
    method: "GET",
    url: new URL(path, ORIGIN).href,
    mode,
    headers: new Headers(),
  });

  return {
    context,
    version,
    shell: cache(SHELL),
    assets: cache(ASSETS),
    network,
    fetched,
    stores,
    fire,
    install: () => fire("install"),
    activate: () => fire("activate"),
    navigate: (path: string) => fire("fetch", { request: request(path, "navigate") }),
    get: (path: string) => fire("fetch", { request: request(path) }),
    constant: <T>(name: string) => runInContext(name, context) as T,
  };
}

/** A network that serves the three routes, each pointing at the given chunks. */
function serve(worker: ReturnType<typeof boot>, chunks: string[]) {
  for (const route of ["/", "/categories", "/profile"]) {
    worker.network.routes.set(route, () => new Response(html(...chunks)));
  }
  worker.network.routes.set("/manifest.webmanifest", () => new Response("{}"));
  for (const chunk of chunks) worker.network.routes.set(chunk, () => new Response("// chunk"));
}

describe("asset cache pruning on activate", () => {
  it("keeps only the chunks the current shell references", async () => {
    const worker = boot();
    // Left behind by earlier deploys, under the same VERSION.
    await worker.assets.put("/_next/static/chunks/old-aaa.js", new Response("old"));
    await worker.assets.put("/_next/static/css/old-bbb.css", new Response("old"));
    await worker.assets.put("/icons/icon-192.png", new Response("icon"));
    serve(worker, ["/_next/static/chunks/new-111.js", "/_next/static/css/new-222.css"]);

    await worker.install();
    await worker.activate();

    expect(worker.assets.paths().sort()).toEqual([
      "/_next/static/chunks/new-111.js",
      "/_next/static/css/new-222.css",
      // Not build output, so not a prune candidate.
      "/icons/icon-192.png",
    ]);
  });

  it("prunes nothing when the shell could not be read", async () => {
    const worker = boot();
    await worker.assets.put("/_next/static/chunks/old-aaa.js", new Response("old"));
    // Install with no network: no HTML cached, so there is no reference list to trust.
    worker.network.offline = true;

    await worker.install();
    await worker.activate();

    expect(worker.assets.paths()).toEqual(["/_next/static/chunks/old-aaa.js"]);
  });

  it("keeps every chunk any precached route references", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/shared.js"]);
    worker.network.routes.set("/profile", () =>
      new Response(html("/_next/static/chunks/shared.js", "/_next/static/chunks/profile-page.js")),
    );
    worker.network.routes.set("/_next/static/chunks/profile-page.js", () => new Response("p"));

    await worker.install();
    await worker.activate();

    expect(worker.assets.paths().sort()).toEqual([
      "/_next/static/chunks/profile-page.js",
      "/_next/static/chunks/shared.js",
    ]);
  });

  it("retires caches from another VERSION", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    worker.stores.set("endless-ai:shell:v0", new FakeCache(() => Promise.reject(new Error("unused"))));
    worker.stores.set("other-app:shell", new FakeCache(() => Promise.reject(new Error("unused"))));

    await worker.install();
    await worker.activate();

    expect([...worker.stores.keys()].sort()).toEqual([
      `${ASSETS}${worker.version}`,
      `${SHELL}${worker.version}`,
      "other-app:shell",
    ]);
  });

  it("caps the asset cache between activations, oldest first", async () => {
    const worker = boot();
    const cap = worker.constant<number>("MAX_ASSET_ENTRIES");
    for (let i = 0; i < cap; i++) {
      await worker.assets.put(`/_next/static/chunks/old-${i}.js`, new Response("x"));
    }
    worker.network.routes.set("/_next/static/chunks/fresh.js", () => new Response("fresh"));

    await worker.get("/_next/static/chunks/fresh.js");

    const paths = worker.assets.paths();
    expect(paths).toHaveLength(cap);
    expect(paths).toContain("/_next/static/chunks/fresh.js");
    expect(paths).not.toContain("/_next/static/chunks/old-0.js");
    expect(paths).toContain("/_next/static/chunks/old-1.js");
  });
});

describe("what the asset cache never evicts or prunes", () => {
  const font = "/_next/static/media/font.woff2";

  async function withShell(worker: ReturnType<typeof boot>, chunks: string[], css = "") {
    await worker.shell.put("/", new Response(html(...chunks)));
    if (css) await worker.assets.put("/_next/static/css/app.css", new Response(css));
  }

  it("keeps the build's own chunks when the cap bites, even though they are the oldest", async () => {
    const worker = boot();
    const cap = worker.constant<number>("MAX_ASSET_ENTRIES");
    // Survivors: their hash is unchanged across deploys, so they were stored once, first.
    const survivors = ["/_next/static/chunks/framework-aaa.js", "/_next/static/chunks/main-bbb.js"];
    await withShell(worker, survivors);
    for (const path of survivors) await worker.assets.put(path, new Response("keep"));
    await worker.assets.put("/icons/icon-192.png", new Response("icon"));
    for (let i = 0; i < cap; i++) {
      await worker.assets.put(`/_next/static/chunks/stale-${i}.js`, new Response("x"));
    }
    worker.network.routes.set("/_next/static/chunks/fresh.js", () => new Response("fresh"));

    await worker.get("/_next/static/chunks/fresh.js");

    const paths = worker.assets.paths();
    expect(paths).toHaveLength(cap);
    for (const path of [...survivors, "/icons/icon-192.png", "/_next/static/chunks/fresh.js"]) {
      expect(paths).toContain(path);
    }
    // The oldest entries nothing references go instead.
    expect(paths).not.toContain("/_next/static/chunks/stale-0.js");
    expect(paths).toContain(`/_next/static/chunks/stale-${cap - 1}.js`);
  });

  it("keeps the fonts only the stylesheet references, when the cap bites", async () => {
    const worker = boot();
    const cap = worker.constant<number>("MAX_ASSET_ENTRIES");
    await withShell(worker, ["/_next/static/css/app.css"], `@font-face{src:url(../media/font.woff2)}`);
    await worker.assets.put(font, new Response("font"));
    for (let i = 0; i < cap; i++) {
      await worker.assets.put(`/_next/static/chunks/stale-${i}.js`, new Response("x"));
    }
    worker.network.routes.set("/_next/static/chunks/fresh.js", () => new Response("fresh"));

    await worker.get("/_next/static/chunks/fresh.js");

    expect(worker.assets.paths()).toContain(font);
  });

  it("does not prune a font the shell's stylesheet references, nor the stylesheet", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/css/app.css"]);
    worker.network.routes.set(
      "/_next/static/css/app.css",
      () => new Response(`@font-face{src:url("../media/font.woff2") format("woff2")}`),
    );
    await worker.assets.put(font, new Response("font"));
    await worker.assets.put("/_next/static/media/gone.woff2", new Response("old"));

    await worker.install();
    await worker.activate();

    expect(worker.assets.paths().sort()).toEqual([font, "/_next/static/css/app.css"].sort());
  });

  it("finishes warming and pruning before it claims the page", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    const order: string[] = [];
    const self = (worker.context as unknown as { self: { clients: { claim: () => Promise<void> } } }).self;
    self.clients.claim = () => {
      order.push(`claim after ${worker.assets.paths().length} cached`);
      return Promise.resolve();
    };

    await worker.install();
    await worker.activate();

    expect(order).toEqual(["claim after 1 cached"]);
  });
});

describe("a failure never costs the player an asset or an upgrade", () => {
  it("returns a fetched asset even when storing or trimming it fails", async () => {
    const worker = boot();
    worker.network.routes.set("/_next/static/chunks/fresh.js", () => new Response("fresh"));
    worker.assets.keys = () => Promise.reject(new Error("quota"));
    worker.assets.put = () => Promise.reject(new Error("quota"));

    const { handled, response } = await worker.get("/_next/static/chunks/fresh.js");

    expect(handled).toBe(true);
    expect(await response!.text()).toBe("fresh");
  });

  it("returns the asset before it trims, and an odd url() in a stylesheet cannot break either", async () => {
    const worker = boot();
    const cap = worker.constant<number>("MAX_ASSET_ENTRIES");
    await worker.shell.put("/", new Response(html("/_next/static/css/app.css")));
    await worker.assets.put("/_next/static/css/app.css", new Response("a{b:url(http://[oops)}"));
    for (let i = 0; i < cap; i++) {
      await worker.assets.put(`/_next/static/chunks/stale-${i}.js`, new Response("x"));
    }
    worker.network.routes.set("/_next/static/chunks/fresh.js", () => new Response("fresh"));

    const { response } = await worker.get("/_next/static/chunks/fresh.js");

    expect(await response!.text()).toBe("fresh");
    // Trimmed anyway: the odd reference is skipped, not fatal.
    expect(worker.assets.paths()).toHaveLength(cap);
  });

  it("still carries, warms and prunes when one earlier activation step throws", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/new.js"]);
    await worker.assets.put("/_next/static/chunks/old.js", new Response("old"));
    await worker.install();
    // Reading the bank for the carry-forward check blows up.
    const shellMatch = worker.shell.match.bind(worker.shell);
    worker.shell.match = (request: string | { url: string }) =>
      absolute(request).endsWith("/bank.json") ? Promise.reject(new Error("boom")) : shellMatch(request);

    await worker.activate();

    expect(worker.assets.paths()).toEqual(["/_next/static/chunks/new.js"]);
  });
});

describe("an upgrade applied offline", () => {
  const OLD_SHELL = "endless-ai:shell:v-old";
  const OLD_ASSETS = "endless-ai:assets:v-old";

  it("has every chunk of the new shell already, because install warmed them while online", async () => {
    const worker = boot();
    worker.stores.set(OLD_ASSETS, new FakeCache(() => Promise.reject(new Error("unused"))));
    worker.stores.set(OLD_SHELL, new FakeCache(() => Promise.reject(new Error("unused"))));
    serve(worker, ["/_next/static/chunks/shared.js", "/_next/static/chunks/new.js"]);
    await worker.install();
    // The player taps reload on the update prompt with the network gone.
    worker.network.offline = true;
    worker.fetched.length = 0;

    await worker.activate();

    expect(worker.assets.paths().sort()).toEqual([
      "/_next/static/chunks/new.js",
      "/_next/static/chunks/shared.js",
    ]);
    expect(worker.fetched).toEqual([]);
    expect(worker.stores.has(OLD_ASSETS)).toBe(false);
  });

  it("warms from any existing cache when there is no network", async () => {
    const worker = boot();
    const oldAssets = new FakeCache(() => Promise.reject(new Error("unused")));
    worker.stores.set(OLD_ASSETS, oldAssets);
    await oldAssets.put("/_next/static/chunks/shared.js", new Response("shared"));
    await worker.shell.put("/", new Response(html("/_next/static/chunks/shared.js")));
    worker.network.offline = true;

    await worker.activate();

    expect(worker.assets.paths()).toEqual(["/_next/static/chunks/shared.js"]);
    expect(worker.fetched).toEqual([]);
  });

  it("does not delete the old caches when the new shell could not be completed", async () => {
    const worker = boot();
    worker.stores.set(OLD_ASSETS, new FakeCache(() => Promise.reject(new Error("unused"))));
    // An install that cached nothing: no HTML to warm from.
    worker.network.offline = true;
    await worker.install();

    await worker.activate();

    expect(worker.stores.has(OLD_ASSETS)).toBe(true);
  });

  it("deletes them once the new shell is complete", async () => {
    const worker = boot();
    worker.stores.set(OLD_ASSETS, new FakeCache(() => Promise.reject(new Error("unused"))));
    serve(worker, ["/_next/static/chunks/a.js"]);
    await worker.install();

    await worker.activate();

    expect(worker.stores.has(OLD_ASSETS)).toBe(false);
  });
});

describe("a route whose precache failed is carried forward", () => {
  const OLD_SHELL = "endless-ai:shell:v-old";

  it("copies the old shell's document for a route the new shell lacks", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    // A flaky 5xx on `/` during install.
    worker.network.routes.set("/", () => new Response("down", { status: 503 }));
    const old = new FakeCache(() => Promise.reject(new Error("unused")));
    worker.stores.set(OLD_SHELL, old);
    await old.put("/", new Response("old home"));
    await old.put("/categories", new Response("old categories"));

    await worker.install();
    expect(await worker.shell.match("/")).toBeUndefined();
    await worker.activate();

    expect(await (await worker.shell.match("/"))!.text()).toBe("old home");
    // Present in the new shell already: not overwritten by the old one.
    expect(await (await worker.shell.match("/categories"))!.text()).toContain("<html>");
    expect(worker.stores.has(OLD_SHELL)).toBe(false);
  });
});

describe("an upgrade never loses the only good bank", () => {
  const bank = (version: string, count = 1) =>
    JSON.stringify({
      version,
      generatedAt: "2026-01-01T00:00:00.000Z",
      count,
      questions: [{ id: "con-1" }],
    });
  const OLD_SHELL = "endless-ai:shell:v-old";

  async function oldShell(worker: ReturnType<typeof boot>, body: string) {
    const cache = new FakeCache(() => Promise.reject(new Error("unused")));
    worker.stores.set(OLD_SHELL, cache);
    await cache.put("/bank.json", new Response(body));
  }
  const stored = async (worker: ReturnType<typeof boot>) =>
    ((await (await worker.shell.match("/bank.json"))!.json()) as { version: string }).version;

  it("copies the old shell's bank across when the new install cached a bad one", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    // A half-deployed copy: 200, but the count does not match.
    worker.network.routes.set("/bank.json", () => new Response(bank("half", 5)));
    await oldShell(worker, bank("good"));

    await worker.install();
    expect(await stored(worker)).toBe("half");
    await worker.activate();

    expect(await stored(worker)).toBe("good");
    expect(worker.stores.has(OLD_SHELL)).toBe(false);
  });

  it("copies it across when the new install cached no bank at all", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    await oldShell(worker, bank("good"));

    await worker.install();
    await worker.activate();

    expect(await stored(worker)).toBe("good");
  });

  it("keeps the new bank when it is good", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    worker.network.routes.set("/bank.json", () => new Response(bank("new")));
    await oldShell(worker, bank("good"));

    await worker.install();
    await worker.activate();

    expect(await stored(worker)).toBe("new");
  });

  it("does not carry a bad old bank forward", async () => {
    const worker = boot();
    serve(worker, ["/_next/static/chunks/a.js"]);
    await oldShell(worker, bank("bad", 9));

    await worker.install();
    await worker.activate();

    expect(await worker.shell.match("/bank.json")).toBeUndefined();
  });
});

describe("navigations are cached by pathname", () => {
  it("shares one entry between `/` and `/?utm_source=x`", async () => {
    const worker = boot();
    worker.network.routes.set("/", () => new Response("home"));

    await worker.navigate("/?utm_source=x");
    await worker.navigate("/");
    await worker.navigate("/?utm_source=y&fbclid=z#section");

    expect(worker.shell.paths()).toEqual(["/"]);
  });

  it("answers an offline visit to a query variant from the cached route", async () => {
    const worker = boot();
    worker.network.routes.set("/categories", () => new Response("categories page"));
    await worker.navigate("/categories?ref=home");
    worker.network.offline = true;

    const { response } = await worker.navigate("/categories?ref=other");

    expect(await response!.text()).toBe("categories page");
    expect(worker.shell.paths()).toEqual(["/categories"]);
  });

  it("falls back to the cached `/` for a route it never saw, without storing it", async () => {
    const worker = boot();
    worker.network.routes.set("/", () => new Response("home"));
    await worker.navigate("/");
    worker.network.offline = true;

    const { response } = await worker.navigate("/never-visited?x=1");

    expect(await response!.text()).toBe("home");
    expect(worker.shell.paths()).toEqual(["/"]);
  });

  it("shows the offline page when nothing was ever cached", async () => {
    const worker = boot();
    worker.network.offline = true;

    const { response } = await worker.navigate("/");

    expect(await response!.text()).toContain("nothing saved on this device");
  });

  it("does not cache an error page or a redirect", async () => {
    const worker = boot();
    worker.network.routes.set("/broken", () => new Response("boom", { status: 500 }));
    worker.network.routes.set("/moved", () => {
      const redirected = new Response("target");
      Object.defineProperty(redirected, "redirected", { value: true });
      return redirected;
    });

    await worker.navigate("/broken");
    await worker.navigate("/moved");

    expect(worker.shell.paths()).toEqual([]);
  });

  it("serves the manifest network-first, under its pathname", async () => {
    const worker = boot();
    worker.network.routes.set("/manifest.webmanifest", () => new Response("v1"));
    await worker.get("/manifest.webmanifest");
    worker.network.routes.set("/manifest.webmanifest", () => new Response("v2"));

    // Online, the new copy wins: a stale manifest is not served from cache.
    expect(await (await worker.get("/manifest.webmanifest")).response!.text()).toBe("v2");
    worker.network.offline = true;
    expect(await (await worker.get("/manifest.webmanifest")).response!.text()).toBe("v2");
  });
});

describe("an offline manifest request", () => {
  it("is an error, never the cached page", async () => {
    const worker = boot();
    worker.network.routes.set("/", () => new Response("home"));
    await worker.navigate("/");
    worker.network.offline = true;

    const { response } = await worker.get("/manifest.webmanifest");

    expect(response!.type).toBe("error");
  });
});

describe("what is served cache-first", () => {
  it("answers build output and icons from the cache without touching the network", async () => {
    const worker = boot();
    await worker.assets.put("/_next/static/chunks/a.js", new Response("cached chunk"));
    await worker.assets.put("/icons/icon-192.png", new Response("cached icon"));

    for (const path of ["/_next/static/chunks/a.js", "/icons/icon-192.png"]) {
      const { handled, response } = await worker.get(path);
      expect(handled).toBe(true);
      expect(await response!.text()).toMatch(/^cached/);
    }
    expect(worker.fetched).toEqual([]);
  });

  it.each([
    "/data.json",
    "/robots.txt",
    "/.well-known/assetlinks.json",
    "/api/feed.json",
    "/logo.png",
    "/font.woff2",
    "/_next/image?url=%2Fa.png&w=64&q=75",
    "/_next/data/build/index.json",
  ])("leaves %s to the network, even when a copy is cached", async (path) => {
    const worker = boot();
    // A stale copy in either cache must not be reachable through the worker.
    const pathname = path.split("?")[0]!;
    await worker.assets.put(pathname, new Response("stale"));
    await worker.shell.put(pathname, new Response("stale"));

    const { handled } = await worker.get(path);

    expect(handled).toBe(false);
  });

  it("ignores a cross-origin request, a POST and a range request", async () => {
    const worker = boot();
    const cross = { method: "GET", url: "https://x.convex.cloud/api/query", mode: "cors", headers: new Headers() };
    const post = { ...cross, url: `${ORIGIN}/_next/static/a.js`, method: "POST" };
    const range = { ...post, method: "GET", headers: new Headers({ range: "bytes=0-9" }) };

    for (const request of [cross, post, range]) {
      expect((await worker.fire("fetch", { request })).handled).toBe(false);
    }
  });
});

describe("the bank", () => {
  const good = {
    version: "abc",
    generatedAt: "2026-01-01T00:00:00.000Z",
    count: 1,
    questions: [{ id: "con-1" }],
  };

  it("answers from the cache and replaces it only with a copy that parses as a bank", async () => {
    const worker = boot();
    worker.network.routes.set("/bank.json", () => new Response(JSON.stringify(good)));
    await worker.install();
    expect(worker.shell.paths()).toContain("/bank.json");

    // A half-deployed copy: wrong count, then an error page, then valid JSON that is no bank.
    for (const make of [
      () => new Response(JSON.stringify({ ...good, count: 5 })),
      () => new Response("<html>502</html>", { status: 502 }),
      () => new Response(JSON.stringify({ hello: "world" })),
    ]) {
      worker.network.routes.set("/bank.json", make);
      const { response } = await worker.get("/bank.json");
      expect(((await response!.json()) as typeof good).version).toBe("abc");
      await new Promise((resolve) => setTimeout(resolve, 0));
      const stored = (await worker.shell.match("/bank.json"))!;
      expect(((await stored.json()) as typeof good).version).toBe("abc");
    }

    const newer = { ...good, version: "def" };
    worker.network.routes.set("/bank.json", () => new Response(JSON.stringify(newer)));
    await worker.get("/bank.json");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(((await (await worker.shell.match("/bank.json"))!.json()) as typeof good).version).toBe("def");
  });
});

describe("shortcuts and ROUTES agree", () => {
  const routes = () => boot().constant<string[]>("ROUTES");
  const precache = () => boot().constant<string[]>("PRECACHE");
  const path = (url: string) => new URL(url, ORIGIN).pathname;

  it("precaches every manifest shortcut and the start URL, so each works offline", () => {
    const m = manifest();
    const shortcuts = (m.shortcuts ?? []).map((s) => path(s.url));

    expect(shortcuts.length).toBeGreaterThan(0);
    for (const url of [...shortcuts, path(m.start_url ?? "/")]) {
      expect(routes()).toContain(url);
    }
  });

  it("precaches the manifest and the bank by name", () => {
    expect(precache()).toEqual(expect.arrayContaining(["/manifest.webmanifest", "/bank.json"]));
  });

  it("serves a manifest whose icons exist on disk", () => {
    for (const icon of manifest().icons ?? []) {
      expect(() => readFileSync(new URL(`../../../public${icon.src}`, import.meta.url))).not.toThrow();
    }
  });
});
