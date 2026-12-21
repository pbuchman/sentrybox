export type LoginState = "start" | "denied" | "expired" | "unavailable";

const messages = {
  start: {
    title: "Sign in to SentryBox",
    purpose: "Monitor errors and investigate issues across your applications.",
    description: "Use your Google Workspace account.",
    action: "Sign in with Google",
  },
  denied: {
    title: "Access denied",
    description: "Choose a different Google Workspace account to sign in.",
    action: "Use another account",
  },
  expired: {
    title: "Sign-in expired",
    description: "Sign in again with Google to continue.",
    action: "Try again",
  },
  unavailable: {
    title: "Sign-in unavailable",
    description: "Please try signing in with Google again in a few minutes.",
    action: "Try again",
  },
};

// Keep this page independent of protected fonts, scripts and stylesheets.
// The cube and palette match CubeMark and the console's design tokens.
const brand = `<header>
  <svg width="36" height="36" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#edeaff" d="M16 3 29 10 16 17 3 10Z"/>
    <path fill="#b7acff" d="M3 12 15 19V30L3 23Z"/>
    <path fill="#8f7eff" d="M29 12 17 19V30L29 23Z"/>
  </svg>
  <span>SentryBox</span>
  <svg class="pattern" width="160" height="88" viewBox="0 0 160 88" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
    <g stroke="#b7acff" stroke-opacity=".35" fill="none">
      <path d="M0 88V52L32 34L64 52V88L32 106ZM0 52L32 70L64 52M32 70V106M32 34V-2L64-20L96-2V34L64 52M32-2L64 16L96-2M64 16V52"/>
      <path d="M96 34L128 52V88L96 106L64 88M64 52L96 70L128 52M96 70V106M96-2L128-20L160-2V34L128 52M96-2L128 16L160-2M128 16V52M160 34L192 52L160 70L128 52M160 70V106"/>
    </g>
    <path fill="#b7acff" fill-opacity=".12" d="M64 52L96 34L128 52L96 70ZM128 16L160-2V34L128 52Z"/>
  </svg>
</header>`;

// Inline G from Google's HTML button generator, https://developers.google.com/identity/branding-guidelines
const googleMark = `<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
</svg>`;

const styles = `
  :root {
    color-scheme: light dark;
    --accent: light-dark(#5145a6, #b7acff);
    --inset: clamp(1rem, 6vw, 2rem);
    font-family: Inter, system-ui, sans-serif;
    color: light-dark(#18212f, #f1f2f7);
    background: light-dark(#f7f8fa, #13151d);
    overflow-wrap: anywhere;
  }
  * { box-sizing: border-box }
  body {
    min-height: 100vh;
    min-height: 100svh;
    margin: 0;
    padding: 1rem;
    display: grid;
    place-items: center;
  }
  main {
    width: min(100%, 26rem);
    min-width: 0;
    background: light-dark(white, #1b1e29);
    border: 1px solid light-dark(#e1e5eb, #343847);
    border-radius: 6px;
    box-shadow: 0 12px 32px rgb(10 12 28 / 10%);
  }
  header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 1.5rem var(--inset);
    background: #29263d;
    border-radius: 5px 5px 0 0;
    color: white;
    font-size: 1.25rem;
    font-weight: 700;
    letter-spacing: -.01em;
  }
  svg { flex: none }
  .pattern {
    position: absolute;
    inset: 0 0 auto auto;
    height: 100%;
    max-width: 40%;
    mask-image: linear-gradient(to right, transparent, black);
  }
  section { padding: var(--inset) }
  h1 { font-size: 1.5rem; letter-spacing: -.025em; line-height: 1.25; margin: 0 }
  p { color: light-dark(#515e73, #bbc1d3); line-height: 1.5; text-wrap: pretty; margin: .5rem 0 1.5rem }
  p:has(+ p) { margin-bottom: .5rem }
  a {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    min-height: 48px;
    padding: 12px;
    background: var(--accent);
    color: light-dark(white, #201e32);
    border: 1px solid transparent;
    border-radius: 5px;
    font-size: .9375rem;
    font-weight: 600;
    text-align: center;
    text-decoration: none;
  }
  .google {
    color: light-dark(#1f1f1f, #e3e3e3);
    background: light-dark(white, #131314);
    border-color: light-dark(#747775, #8e918f);
    font: 500 .875rem/1.25rem "Google Sans", system-ui, sans-serif;
  }
  a:hover { box-shadow: 0 2px 8px rgb(10 12 28 / 15%); border-color: currentColor }
  a:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px }
  @media (max-width: 19rem) {
    body { padding: 0 }
    header, a { flex-wrap: wrap }
    .pattern { display: none }
  }
`;

export function renderLogin(state: LoginState, next: string): string {
  const { title, description, action } = messages[state];
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · SentryBox</title>
  <style>${styles}</style>
</head>
<body>
  <main>
    ${brand}
    <section>
      <h1>${title}</h1>
      ${state === "start" ? `<p>${messages.start.purpose}</p>` : ""}
      <p>${description}</p>
      <a tabindex="0"${state === "start" ? ' class="google"' : ""} href="/auth/google/start?next=${encodeURIComponent(next)}">
        ${state === "start" ? googleMark : ""}<span>${action}</span>
      </a>
    </section>
  </main>
</body>
</html>`;
}
