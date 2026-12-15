import { sanitizeFilter } from "../quiz/filter";
import { readJson, writeJson } from "./storage";

const KEY = "endless-ai:filter:v1";

/** Category filter for fun-mode play (#12). Empty = whole bank. */
export function readFilter(): string[] {
  return readJson(KEY, sanitizeFilter, []);
}

export function writeFilter(categories: string[]): void {
  writeJson(KEY, categories);
}
