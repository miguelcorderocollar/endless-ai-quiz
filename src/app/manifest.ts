import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  // Dev-only branding (#28): a dev install reads as dev. Prod untouched.
  const isDev = process.env.NODE_ENV === "development";
  return {
    name: isDev ? "[dev] Endless AI" : "Endless AI",
    short_name: isDev ? "[dev] AI" : "Endless AI",
    description:
      "An endless general knowledge quiz about AI. Four options, no timer, keep going until you quit.",
    // Pins the install identity. Without an `id` the browser derives one from
    // `start_url`, so a later change to that path silently installs a second
    // copy of the app next to the first.
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    // Browsers that understand `display_override` walk it in order and fall
    // back to `display`: a standalone window, or a minimal-ui one where
    // standalone is not offered, before an ordinary tab.
    display_override: ["standalone", "minimal-ui"],
    // One question at a time, thumb-reachable. The quiz never uses the width.
    orientation: "portrait",
    categories: ["games", "education"],
    background_color: "#0a0b0d",
    theme_color: "#0a0b0d",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    // Android's richer install sheet needs these, one set per form factor.
    // Captures of the real app; see `public/screenshots/`.
    screenshots: [
      {
        src: "/screenshots/quiz-narrow.webp",
        sizes: "780x1688",
        type: "image/webp",
        form_factor: "narrow",
        label: "A question with four options",
      },
      {
        src: "/screenshots/answer-narrow.webp",
        sizes: "780x1688",
        type: "image/webp",
        form_factor: "narrow",
        label: "Instant feedback, with the reason and a source",
      },
      {
        src: "/screenshots/quiz-wide.webp",
        sizes: "1280x720",
        type: "image/webp",
        form_factor: "wide",
        label: "The quiz on a desktop window",
      },
    ],
    // Long-press the home screen icon. Both routes are real pages, so this is
    // navigation, not a separate code path to keep alive.
    shortcuts: [
      {
        name: "Categories",
        short_name: "Cats",
        url: "/categories",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Your profile",
        short_name: "Profile",
        url: "/profile",
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
