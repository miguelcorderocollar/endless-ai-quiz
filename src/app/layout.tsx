import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Instrument_Serif } from "next/font/google";

import { ServiceWorker } from "@/components/ServiceWorker";
import { EARLY_PROMPT_SCRIPT } from "@/lib/pwa/earlyPrompt";
import { PRODUCTION_HOST } from "@/lib/site";
import "./globals.css";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});

const instrument = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-instrument",
  display: "swap",
});

/** Dev-only branding (#28): automatic via NODE_ENV, zero prod effect. */
const isDev = process.env.NODE_ENV === "development";

/** The deployment's own origin, so link-preview image URLs are absolute and a
 * preview deployment's card points at its own image, not production's. */
function siteUrl(): string {
  const { VERCEL_ENV, VERCEL_PROJECT_PRODUCTION_URL, VERCEL_URL, PORT } = process.env;
  if (VERCEL_ENV === "production") {
    return `https://${VERCEL_PROJECT_PRODUCTION_URL ?? PRODUCTION_HOST}`;
  }
  if (VERCEL_URL) return `https://${VERCEL_URL}`;
  return `http://localhost:${PORT ?? 3000}`;
}

const SITE_NAME = "Endless AI";
const HOME_TITLE = "Endless AI: an endless quiz about AI";
const DESCRIPTION =
  "An endless general knowledge quiz about AI. Four options, no timer, no sign-up. Keep going until you quit.";
const devPrefix = isDev ? "[dev] \u{1F477} " : "";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  // Each route sets its own `title` and the template adds the brand, so a tab,
  // a bookmark and a shared link all say which screen they are.
  title: { default: `${devPrefix}${HOME_TITLE}`, template: `${devPrefix}%s | ${SITE_NAME}` },
  description: DESCRIPTION,
  // The card a shared link unfurls into. The image comes from the
  // `opengraph-image` and `twitter-image` files next to this one.
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: HOME_TITLE,
    description: DESCRIPTION,
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: DESCRIPTION,
  },
  icons: {
    icon: [{ url: isDev ? "/icon-dev.svg" : "/icon.svg", type: "image/svg+xml" }],
    apple: "/icons/apple-touch-icon.png",
  },
  // iOS has no install prompt and no install API. These tags are the whole
  // install path there, and they only take effect once the app has been added
  // to the home screen, so browser mode pays nothing for them.
  appleWebApp: {
    capable: true,
    title: "Endless AI",
    // A dark room with one bright accent: black bars, light text.
    statusBarStyle: "black-translucent",
  },
  // Next emits only the standard `mobile-web-app-capable` for `capable` above
  // (PR vercel/next.js#70363 replaced Apple's tag with it because Chrome warns
  // about the old one), and dropped it in a release where splash images on
  // iPhone stopped working for people relying on it (vercel/next.js#74524,
  // closed as not planned). iOS standalone mode comes from the manifest's
  // `display`, but the launch image and `navigator.standalone` still want the
  // Apple spelling, and iOS is the one platform we cannot verify from here.
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0b0d",
  // Lets the background bleed under the notch and the home indicator once
  // installed. `frame-t/x/b` in globals.css pads the content back in.
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
      <html lang="en" suppressHydrationWarning className={`${plexSans.variable} ${plexMono.variable} ${instrument.variable}`}>
      <head>
        {/* Catches `beforeinstallprompt` before hydration (lib/pwa/earlyPrompt.ts). */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_PROMPT_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">
        <div className="relative z-2">
          {/* No Convex provider: the web is guest-only and makes no backend
              calls (#116, docs/architecture.md section 3). */}
          {children}
        </div>
        <ServiceWorker />
      </body>
    </html>
  );
}
