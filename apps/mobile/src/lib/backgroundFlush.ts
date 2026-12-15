import { AppState } from "react-native";

/**
 * Calls `flush` whenever the app leaves the foreground (`inactive` on iOS,
 * `background`), so answers short of a full batch still go out (#110). Returns
 * the cleanup. `OutboxFlusher` runs it only while signed in and online, so a
 * guest or an offline phone never reaches `flush`.
 */
export function flushOnBackground(flush: () => unknown): () => void {
  const subscription = AppState.addEventListener("change", (next) => {
    if (next !== "active") void flush();
  });
  return () => subscription.remove();
}
