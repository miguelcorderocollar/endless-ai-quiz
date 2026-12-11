export type Flow = "signIn" | "signUp";

/** A sign-in or sign-up failure in words a player can act on. */
export function friendlyError(raw: unknown, flow: Flow): string {
  const message = raw instanceof Error ? raw.message : String(raw);
  if (/already exists|already registered|taken/i.test(message)) {
    return "That email already has an account. Sign in instead.";
  }
  if (
    /InvalidPassword|invalid credentials|verify the password/i.test(message)
  ) {
    return "That email and password do not match.";
  }
  if (/Invalid password|needs 8\+ characters|too short/i.test(message)) {
    return "Password needs 8 or more characters.";
  }
  if (/valid email|InvalidArgument|email address/i.test(message)) {
    return "That does not look like an email address.";
  }
  if (/fetch|network|failed to|timeout/i.test(message)) {
    return "Could not reach the server. Check your connection and try again.";
  }
  return flow === "signIn"
    ? "Could not sign in. Try again."
    : "Could not create the account.";
}
