import { SettingsSwitch, FormActions } from "../design-system/templates.js";
import { TextField } from "../design-system/patterns.js";
import { MaterialSymbol } from "../design-system/symbols.js";
import { Action } from "../design-system/controls.js";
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
          <MaterialSymbol
            name={connected ? "check_circle" : "error"}
            size={18}
          />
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
          <Action
            intent={connected ? "secondary" : "confirm"}
            type="button"
            disabled={busy}
            onClick={() => change(connected ? "disconnect" : "connect")}
          >
            {connected ? "Disconnect" : "Connect Gmail"}
          </Action>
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
              <Action
                intent="secondary"
                type="button"
                ref={edit}
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                Change
              </Action>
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
          <TextField
            label="Dot email address"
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
          <FormActions>
            {editing && (
              <Action
                intent="cancel"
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
              </Action>
            )}
            <Action intent="save" type="submit" disabled={busy || !connected}>
              {first ? "Save and enable Dot" : "Save address"}
            </Action>
          </FormActions>
        </form>
      )}
      {!first && (
        <SettingsSwitch
          title="Let me assign issues to Dot"
          description={
            connected
              ? "Email Dot when I confirm an assignment."
              : "Connect Gmail to assign issues to Dot."
          }
          checked={enabled}
          disabled={busy || !allowed || editing}
          onChange={(checked) => {
            if (c.recipient)
              change({ recipient: c.recipient, enabled: checked });
          }}
        />
      )}
    </>
  );
}
