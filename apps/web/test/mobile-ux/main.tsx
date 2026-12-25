import "../../src/design-system/tokens.css";
import "../../src/design-system/components.css";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import "../../src/mobile/mobile.css";
import { MobileShell } from "../../src/mobile/shell.js";
import { createScenario, seedScenario, scenarioIds } from "./scenarios.js";
import { v21Now, v21Scenarios } from "./v21.js";
const root = createRoot(document.getElementById("root")!);
function start(id: string, fresh: boolean) {
  if (fresh) seedScenario(id);
  let now = Date.now();
  if (v21Scenarios.includes(id)) {
    Date.now = () => v21Now;
    now = v21Now;
  } else if (id.startsWith("S6")) {
    const base = Date.parse(
      id === "S6-midnight" ? "2026-12-24T00:01:00Z" : "2026-12-23T05:59:00Z",
    );
    const elapsed = performance.now();
    const live = id === "S6-live" || id === "S6-delayed";
    Date.now = () =>
      base +
      (live ? Math.floor(performance.now() - elapsed) : 0) -
      (id === "S6-skew" ? 3 * 3600000 : 0);
    now = base;
  }
  window.scrollTo(0, 0);
  root.render(<MobileShell {...createScenario(id, now)} />);
}
function Chooser() {
  const [error, setError] = useState(false);
  function launch(fresh: boolean) {
    const value = document
      .querySelector<HTMLInputElement>("#scenario")!
      .value.trim()
      .toLowerCase();
    const id = scenarioIds.find((item) => item.toLowerCase() === value);
    if (id) start(id, fresh);
    else setError(true);
  }
  return (
    <main id="chooser">
      <strong>SB_UX_ONLY</strong>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          launch(true);
        }}
      >
        <label htmlFor="scenario">Scenario ID</label>
        <input
          id="scenario"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
        />
        <button type="submit">Start selected</button>
        <button type="button" onClick={() => launch(false)}>
          Resume selected
        </button>
        {error && <p role="alert">Unknown scenario ID</p>}
      </form>
      {scenarioIds.map((id) => (
        <section key={id} id={id}>
          <h2>{id}</h2>
          <button type="button" onClick={() => start(id, true)}>
            Start fresh
          </button>
          <button type="button" onClick={() => start(id, false)}>
            Resume
          </button>
        </section>
      ))}
    </main>
  );
}
const direct = new URLSearchParams(location.search).get("scenario");
if (direct && v21Scenarios.includes(direct)) start(direct, true);
else root.render(<Chooser />);
