import type { QuestionSource } from "./schema";

/** The Learn button target, or null when the question has no verifiable source. */
export function sourceHref(source: QuestionSource): string | null {
  switch (source.kind) {
    case "wikipedia":
      return `https://en.wikipedia.org/wiki/${encodeURIComponent(
        source.title.replace(/ /g, "_"),
      )}`;
    case "url":
      return source.url;
    case "none":
      return null;
  }
}

export function sourceLabel(source: QuestionSource): string | null {
  switch (source.kind) {
    case "wikipedia":
      return source.label;
    case "url":
      return source.label;
    case "none":
      return null;
  }
}
