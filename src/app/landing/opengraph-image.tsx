import { ImageResponse } from "next/og";

import { COPY, HEADLINES, formatCount } from "@/lib/landing/copy";
import { landingFacts } from "@/lib/landing/facts";

/**
 * The share image for `/landing`, rendered once at build
 * time and served from this origin. It uses the renderer's built-in font: the
 * brand faces are fetched by `next/font` and are not readable from here.
 */
export const alt = "Endless AI: the endless quiz about AI";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#0a0b0d";
const PAPER = "#f2efe9";
const SIGNAL = "#d6ff3f";
const MUTED = "#8b9099";

export default function LandingOgImage() {
  const facts = landingFacts();
  const line = [
    facts.count > 0 ? `${formatCount(facts.count)} ${COPY.stats.questions}` : null,
    ...COPY.share,
  ]
    .filter(Boolean)
    .join("  ·  ");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          background: INK,
          color: PAPER,
        }}
      >
        <div style={{ display: "flex", fontSize: 44 }}>
          Endless <span style={{ color: SIGNAL, marginLeft: 12 }}>AI</span>
        </div>
        <div style={{ display: "flex", fontSize: 92, lineHeight: 1.05, letterSpacing: -2, maxWidth: 980 }}>
          {HEADLINES.a}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 28, color: MUTED }}>{line}</div>
          <div
            style={{
              display: "flex",
              fontSize: 26,
              letterSpacing: 4,
              padding: "14px 28px",
              background: SIGNAL,
              color: INK,
            }}
          >
            {COPY.cta.toUpperCase()}
          </div>
        </div>
      </div>
    ),
    size,
  );
}
