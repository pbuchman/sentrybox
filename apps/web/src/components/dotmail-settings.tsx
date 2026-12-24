import { useState } from "react";
import { setupUrl, type Connection, type Mode } from "../api/dotmail.js";
import { useDotmail } from "./dotmail-context.js";
import "./dotmail.css";

const modes: Record<Mode, string> = {
  off: "Off",
  test: "Test only",
  active: "Real issues",
};
const testStatus = {
  unknown: "Delivery unknown",
  accepted: "Gmail accepted",
  limited: "Rate limited",
  rejected: "Test rejected",
};
const reasons: Record<string, string> = {
  authorization_denied:
    "Authorization was not completed. Use the approved account and grant send access.",
  grant_lost: "Gmail access expired. Connect Gmail again.",
  api_disabled: "The Gmail API is disabled. Check the Google project.",
  access_denied:
    "Google denied send access. Check the account and permissions.",
  unavailable: "Gmail is unavailable. Check the connection.",
};
export function DotmailSettings({ native = false }: { native?: boolean }) {
  const state = useDotmail();
  if (!state) return null;
  const { owner, problem, busy, refresh } = state;
  return (
    <section className="dotmail" aria-label="Django notifications">
      {problem && <div role="alert">{problem}</div>}
      {busy && <div role="status">Checking Gmail connection…</div>}
      {!problem && !busy && !owner && <p>Unavailable for this account.</p>}
      {owner && !problem && (
        <Settings
          key={owner.connection.bindingVersion}
          connection={owner.connection}
          native={native}
        />
      )}
      {(owner || problem) && (
        <button
          type="button"
          className="button sb-quiet"
          onClick={refresh}
          disabled={busy}
        >
          Refresh connection
        </button>
      )}
    </section>
  );
}
function Settings({
  connection: c,
  native,
}: {
  connection: Connection;
  native: boolean;
}) {
  const { change, busy } = useDotmail()!;
  const [mode, setMode] = useState(c.mode);
  const [byDefault, setDefault] = useState(c.notifyByDefault);
  const [disconnect, setDisconnect] = useState(false);
  const changed = mode !== c.mode || byDefault !== c.notifyByDefault;
  const test = c.lastTest;
  const [checkedCode, setCheckedCode] = useState<string | null>(null);
  const uncertain = test?.status === "unknown";
  return (
    <>
      <div>
        <strong>
          {c.connected ? "Connected · " + modes[c.mode] : "Gmail disconnected"}
        </strong>
        <p>
          From <bdi>{c.sender}</bdi>
          <br />
          To <bdi>{c.recipient}</bdi>
        </p>
      </div>
      {c.reason && (
        <div role="alert">{reasons[c.reason] ?? "Check Gmail access."}</div>
      )}
      {!c.connected ? (
        <>
          <p>
            Allow SentryBox to send email through Gmail. It cannot read your
            inbox. After connecting, only tests are enabled.
          </p>
          {!c.canConnect && (
            <p>Continue in the public console with the same account.</p>
          )}
          {native || c.canConnect ? (
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() => change("connect")}
            >
              Connect Gmail
            </button>
          ) : (
            <a
              className="button button-primary"
              href={setupUrl}
              rel="noreferrer"
            >
              Connect Gmail
            </a>
          )}
        </>
      ) : null}
      {test && (
        <div role="status">
          <strong>{testStatus[test.status]}</strong>
          <p>
            Last test ·{" "}
            <time dateTime={test.at}>{new Date(test.at).toLocaleString()}</time>
            <br />
            Compare <code>{test.code}</code> with Django’s message.
            {test.status === "accepted" && " Receipt by Django is unconfirmed."}
            {test.status === "unknown" &&
              " Check Gmail and Dotmail before sending another test."}
          </p>
        </div>
      )}
      {c.connected && (
        <>
          {c.mode !== "off" && (
            <div>
              <p>
                Send one fictional email marked [TEST]. It creates no agent task
                and authorizes no work.
              </p>
              {uncertain && (
                <label>
                  <input
                    type="checkbox"
                    checked={checkedCode === test.code}
                    disabled={busy || disconnect}
                    onChange={(event) =>
                      setCheckedCode(
                        event.currentTarget.checked ? test.code : null,
                      )
                    }
                  />
                  I checked Gmail and Dotmail. The previous test may have
                  arrived.
                </label>
              )}
              <button
                type="button"
                className="button"
                disabled={
                  busy || disconnect || (uncertain && checkedCode !== test.code)
                }
                onClick={(e) => {
                  if (e.detail < 2) {
                    setCheckedCode(null);
                    change("test");
                  }
                }}
              >
                Send test
              </button>
            </div>
          )}
          <fieldset disabled={busy || disconnect}>
            <legend>Notifications</legend>
            {(Object.keys(modes) as Mode[]).map((choice) => (
              <label key={choice}>
                <input
                  type="radio"
                  name="dotmail-mode"
                  checked={mode === choice}
                  onChange={() => {
                    setMode(choice);
                    if (choice !== "active") setDefault(false);
                  }}
                />
                {modes[choice]}
              </label>
            ))}
            {mode === "active" && (
              <label>
                <input
                  type="checkbox"
                  checked={byDefault}
                  onChange={(event) => setDefault(event.currentTarget.checked)}
                />
                Notify Django by default
              </label>
            )}
          </fieldset>
          <p>
            Real issues require a preview and confirmation. Changing either
            setting holds pending emails and invalidates earlier approvals.
            Turning notifications back on sends nothing.
          </p>
          <div className="agent-row">
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !changed || disconnect}
              onClick={() => change({ mode, notifyByDefault: byDefault })}
            >
              Save settings
            </button>
            {!disconnect && (
              <button
                type="button"
                className="button sb-quiet"
                disabled={busy}
                onClick={() => setDisconnect(true)}
              >
                Disconnect Gmail
              </button>
            )}
          </div>
          {disconnect && (
            <div>
              <p>
                Disconnecting deletes SentryBox’s local grant and holds pending
                emails. Google permissions and your sign-in stay in place.
              </p>
              <div className="agent-row">
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => setDisconnect(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="button button-danger"
                  disabled={busy}
                  onClick={(e) => {
                    if (e.detail < 2) change("disconnect");
                  }}
                >
                  Confirm disconnect
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
