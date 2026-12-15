import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium } from "@playwright/test";

import { PRODUCTION_HOST } from "../src/lib/site.ts";
import { parseCli, runMain } from "./lib/cli.mts";

/**
 * Renders the link-preview card (#151): `src/app/opengraph-image.png`, 1200x630.
 * Next serves it from the file convention and puts the absolute URL in
 * `og:image`, and in `twitter:image` too (no separate twitter file needed).
 *
 * Committed, not generated per build, for the reason the grain is: the card
 * wants Instrument Serif and IBM Plex, which `next/og` would have to fetch at
 * build time, and a build that needs the network for a nicety is a build that
 * can fail. This script fetches the fonts from Google Fonts, so it needs a
 * connection, and it only matters when the card's design changes.
 *
 * Run with `npm run assets:og`. The sample question is a real one from the
 * bank (hst-0020), shown revealed so the lime reads as the product's colour.
 */
const projectRoot = new URL("..", import.meta.url).pathname;

const html = `<!doctype html>
<html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500&family=Instrument+Serif:ital@0;1&display=block">
<style>
  :root { --ink:#0a0b0d; --line:#23262b; --paper:#f2efe9; --signal:#d6ff3f; --muted:#6f7580; }
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 1200px; height: 630px; background: var(--ink); color: var(--paper);
    font-family: "IBM Plex Sans", system-ui, sans-serif; overflow: hidden; }
  .card { position: relative; width: 1200px; height: 630px; padding: 48px 72px 44px; display: flex; flex-direction: column; }
  .bar { position: absolute; left: 0; top: 0; width: 12px; height: 630px; background: var(--signal); }
  .brand { font-family: "Instrument Serif", Georgia, serif; font-size: 76px; letter-spacing: -0.01em; line-height: 1; }
  .brand b { font-weight: 400; color: var(--signal); }
  .tag { margin-top: 14px; font-family: "IBM Plex Mono", monospace; font-size: 22px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--muted); }
  .q { margin-top: 34px; font-family: "Instrument Serif", Georgia, serif; font-size: 54px; line-height: 1.2; max-width: 980px; }
  .opts { margin-top: 26px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px 16px; }
  .opt { display: flex; gap: 18px; align-items: baseline; border: 2px solid var(--line); padding: 14px 20px; font-size: 26px; }
  .opt kbd { font-family: "IBM Plex Mono", monospace; font-size: 18px; letter-spacing: 0.16em; opacity: 0.6; }
  .opt.right { background: var(--signal); border-color: var(--signal); color: var(--ink); }
  .foot { margin-top: auto; display: flex; justify-content: space-between; align-items: baseline;
    font-family: "IBM Plex Mono", monospace; font-size: 22px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--muted); }
  .foot span:first-child { color: var(--paper); }
</style></head>
<body><div class="card">
  <div class="bar"></div>
  <div class="brand">Endless <b>AI</b></div>
  <div class="tag">An endless quiz about AI</div>
  <div class="q">Who introduced generative adversarial networks (GANs) in 2014?</div>
  <div class="opts">
    <div class="opt"><kbd>A</kbd>Geoffrey Hinton</div>
    <div class="opt"><kbd>B</kbd>Yann LeCun</div>
    <div class="opt"><kbd>C</kbd>Yoshua Bengio</div>
    <div class="opt right"><kbd>D</kbd>Ian Goodfellow</div>
  </div>
  <div class="foot"><span>No login. No timer.</span><span>${PRODUCTION_HOST}</span></div>
</div></body></html>`;

export async function main(argv: string[]): Promise<void> {
  parseCli("og-image", {}, argv);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    await page.setContent(html, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ type: "png" });
    writeFileSync(join(projectRoot, "src", "app", "opengraph-image.png"), png);
    console.log(`Wrote 1200x630 src/app/opengraph-image.png (${Math.round(png.length / 1024)}kB)`);
  } finally {
    await browser.close();
  }
}

await runMain(import.meta, main);
