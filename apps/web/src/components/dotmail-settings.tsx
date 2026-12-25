import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { setupUrl, validRecipient, type Connection } from "../api/dotmail.js";
import { useDotmail } from "./dotmail-context.js";
import "./dotmail.css";

export function DotmailSettings({ native = false }: { native?: boolean }) {
  const state = useDotmail();
  const enter = useEffectEvent(() => state?.refresh());
  useLayoutEffect(() => enter(), []);
  if (!state) return null;
  const { owner, problem, busy } = state;
  return (
    <section className="dotmail" aria-label="Dot integration" aria-busy={busy}>
      {problem && <div role="alert">{problem}</div>}
      {!owner &&
        (busy ? (
          <div role="status">Checking Gmail connection…</div>
        ) : (
          !problem && <p>Unavailable for this account.</p>
        ))}
      {owner && (
        <Settings
          key={owner.connection.bindingVersion}
          connection={owner.connection}
          native={native}
        />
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
  const { change, busy, owner } = useDotmail()!;
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState(c.recipient ?? "");
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const id = useId();
  const first = !c.recipient;
  const connected = c.connected;
  const allowed = connected && !!c.recipient;
  const enabled = allowed && c.enabled;
  useLayoutEffect(() => {
    if (editing || (connected && first)) field.current?.focus();
    if (editing) field.current?.select();
    if (!native || !editing) return;
    const input = field.current;
    const reveal = () => {
      if (input === document.activeElement)
        input?.scrollIntoView?.({ block: "nearest" });
    };
    reveal();
    window.visualViewport?.addEventListener("resize", reveal);
    return () => window.visualViewport?.removeEventListener("resize", reveal);
  }, [editing, first, connected, native]);
  return (
    <>
      <div className="dot-connection">
        <h3 aria-live="polite">
          <svg
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="10"
              cy="10"
              r="9"
              fill={connected ? "var(--resolved, #167551)" : "currentColor"}
            />
            <path
              d={connected ? "m5.9 10 2.8 2.8 5.6-5.6" : "M6 10h8"}
              stroke="#fff"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {connected ? "Gmail connected" : "Gmail disconnected"}
        </h3>
        {!connected && !native && !owner?.api.canConnect ? (
          <a
            className="button button-primary"
            href={setupUrl}
            rel="noreferrer"
            target="_blank"
          >
            Connect Gmail
          </a>
        ) : (
          <button
            type="button"
            className={connected ? "button" : "button button-primary"}
            disabled={busy}
            onClick={() => change(connected ? "disconnect" : "connect")}
          >
            {connected ? "Disconnect" : "Connect Gmail"}
          </button>
        )}
      </div>
      {first ? (
        <p>
          {connected ? "From " : "Use "}
          <strong>
            <bdi>{c.sender}</bdi>
          </strong>
          {!connected && " to email Dot when you assign an issue."}
        </p>
      ) : (
        <dl>
          <dt>From</dt>
          <dd>
            <bdi>{c.sender}</bdi>
          </dd>
          <dt>Dot email</dt>
          <dd>
            <bdi>{c.recipient}</bdi>
            {!editing && connected && (
              <button
                className="dot-change"
                type="button"
                ref={edit}
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                Change
              </button>
            )}
          </dd>
          <dt>Last email sent</dt>
          <dd>
            {c.lastSentAt ? (
              <time dateTime={c.lastSentAt}>
                {new Date(c.lastSentAt).toLocaleString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            ) : (
              "Not yet"
            )}
          </dd>
        </dl>
      )}
      {(first || editing) && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !connected) return;
            const recipient = address
              .trim()
              .replace(/@dotmail\.com$/iu, "@dotmail.com");
            if (!validRecipient(recipient)) {
              setInvalid(true);
              field.current?.focus();
              return;
            }
            change({ recipient, enabled: first || enabled });
          }}
        >
          <label htmlFor={id}>Dot email address</label>
          <input
            id={id}
            ref={field}
            type="email"
            placeholder="name@dotmail.com"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            required
            maxLength={254}
            aria-invalid={invalid}
            aria-describedby={invalid ? id + "-error" : undefined}
            value={address}
            disabled={busy}
            onChange={(event) => {
              setAddress(event.currentTarget.value);
              setInvalid(false);
            }}
          />
          {invalid && (
            <div role="alert" id={id + "-error"}>
              Enter your Dot email ending in @dotmail.com.
            </div>
          )}
          <div className="dot-choices">
            {editing && (
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setAddress(c.recipient ?? "");
                  setInvalid(false);
                  requestAnimationFrame(() => edit.current?.focus());
                }}
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              className="button button-primary"
              disabled={busy || !connected}
            >
              {first ? "Save and enable Dot" : "Save address"}
            </button>
          </div>
        </form>
      )}
      {!first && (
        <button
          type="button"
          className="dot-toggle"
          role="switch"
          aria-checked={enabled}
          aria-labelledby={id + "-label"}
          aria-describedby={id + "-hint"}
          disabled={busy || !allowed || editing}
          onClick={() => {
            if (c.recipient)
              change({ recipient: c.recipient, enabled: !enabled });
          }}
        >
          <span>
            <strong id={id + "-label"}>Let me assign issues to Dot</strong>
            <span id={id + "-hint"}>
              {!connected
                ? "Connect Gmail to assign issues to Dot."
                : "Email Dot when I confirm an assignment."}
            </span>
          </span>
          <span aria-hidden="true">
            {enabled ? "On" : "Off"}
            <span className="dot-track" />
          </span>
        </button>
      )}
    </>
  );
}
