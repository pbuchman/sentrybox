export type LoginState = "start" | "denied" | "expired" | "unavailable";

export function renderLogin(state: LoginState, next: string): string {
  const text = {
    start: "Sign in to SentryBox.",
    denied: "This account cannot sign in.",
    expired: "This sign-in attempt has expired.",
    unavailable: "Sign-in is temporarily unavailable.",
  };
  const action =
    state === "denied"
      ? "Use another account"
      : state === "start"
        ? "Sign in with Google"
        : "Try again";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in to SentryBox</title><main><h1>SentryBox</h1><p>${text[state]}</p><a href="/auth/google/start?next=${encodeURIComponent(next)}">${action}</a></main></html>`;
}
