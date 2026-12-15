/** One thing a content check found. `id` is a question id, a file name or "corpus". */
export type Finding = {
  level: "error" | "warn";
  rule: string;
  id: string;
  message: string;
};

export const error = (id: string, rule: string, message: string): Finding => ({
  level: "error",
  rule,
  id,
  message,
});

export const warn = (id: string, rule: string, message: string): Finding => ({
  level: "warn",
  rule,
  id,
  message,
});
