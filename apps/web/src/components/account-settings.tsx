import { DotmailSettings } from "./dotmail-settings.js";
import { useDotmail } from "./dotmail-context.js";
import {
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePreferences } from "../preferences.js";
import { AccountContext } from "./account-menu.js";
import { Icon } from "./icons.js";
import "../styles/account-settings.css";

const sections = {
  account: "Account",
  preferences: "Preferences",
  sessions: "Sessions",
  dot: "Dot integration",
};
export type SettingsSection = keyof typeof sections;

export function AccountSettings({
  section,
  onClose,
}: {
  section: SettingsSection;
  onClose: () => void;
}) {
  const account = useContext(AccountContext);
  const mail = useDotmail();
  const [active, setActive] = useState(section);
  const panel = useRef<HTMLDialogElement>(null);
  const checkAccess = useEffectEvent(() => mail?.refresh());
  useLayoutEffect(() => {
    // A failed initial check hides the Dot tab, so opening it cannot be the only retry.
    checkAccess();
    const dialog = panel.current!;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);
  return (
    <dialog
      className="preference-dialog account-settings"
      ref={panel}
      aria-labelledby="settings-title"
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="dialog-heading">
        <h2 id="settings-title">{account ? "Settings" : "Preferences"}</h2>
        <button
          type="button"
          aria-label="Close settings"
          className="button"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {account ? (
        <nav aria-label="Settings sections">
          {(Object.keys(sections) as SettingsSection[])
            .filter((key) => key !== "dot" || mail?.owner)
            .map((key) => (
              <button
                type="button"
                className="button"
                aria-pressed={active === key}
                key={key}
                onClick={() => setActive(key)}
              >
                {sections[key]}
              </button>
            ))}
        </nav>
      ) : null}
      {active === "account" ? (
        account?.viewer ? (
          <div className="account-details">
            {account.viewer.name ? (
              <strong>{account.viewer.name}</strong>
            ) : null}
            <span>{account.viewer.email}</span>
          </div>
        ) : (
          <p>
            Account details unavailable. Sign in again to refresh your profile.
          </p>
        )
      ) : null}
      {active === "dot" && <DotmailSettings />}
      {active === "preferences" ? <Preferences /> : null}
      {active === "sessions" && account ? (
        <Sessions onConfirm={() => void account.logout(true)} />
      ) : null}
    </dialog>
  );
}

function Sessions({ onConfirm }: { onConfirm: () => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  function open() {
    const modal = dialog.current!;
    if (typeof modal.showModal === "function") modal.showModal();
    else modal.open = true;
    cancel.current?.focus();
  }
  function dismiss() {
    const modal = dialog.current!;
    if (typeof modal.close === "function") modal.close();
    else modal.open = false;
    trigger.current?.focus();
  }
  return (
    <>
      <h3>Current session</h3>
      <p>
        Use <strong>Log out</strong> in the account menu to end only this
        session.
      </p>
      <p>
        Logging out everywhere ends all SentryBox sessions for this account. It
        does not sign you out of Google.
      </p>
      <button
        ref={trigger}
        className="button"
        type="button"
        aria-haspopup="dialog"
        onClick={open}
      >
        Log out everywhere
      </button>
      <dialog
        ref={dialog}
        className="preference-dialog"
        aria-labelledby="logout-prompt"
        onCancel={(event) => {
          event.preventDefault();
          dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div className="dialog-heading">
          <h2 id="logout-prompt">
            Log out of SentryBox on all devices, including this one?
          </h2>
          <button
            type="button"
            className="button"
            aria-label="Close confirmation"
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-actions">
          <button
            type="button"
            className="button"
            ref={cancel}
            onClick={dismiss}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-danger"
            onClick={(event) => {
              if (event.detail < 2) onConfirm();
            }}
          >
            Log out everywhere
          </button>
        </div>
      </dialog>
    </>
  );
}

export function PreferenceSaveWarning() {
  const { retryAccountSave } = usePreferences();
  if (!retryAccountSave) return null;
  return (
    <div className="storage-warning" role="alert">
      Preferences not saved{" "}
      <button className="button" type="button" onClick={retryAccountSave}>
        Retry
      </button>
    </div>
  );
}

function Preferences() {
  const account = useContext(AccountContext);
  const { prefs, change, failed, clear } = usePreferences();
  return (
    <>
      <fieldset>
        <legend>Theme</legend>
        {(["system", "light", "dark"] as const).map((theme) => (
          <label key={theme}>
            <input
              type="radio"
              name="theme"
              checked={prefs.theme === theme}
              onChange={() => change({ theme })}
            />
            {theme[0]?.toUpperCase()}
            {theme.slice(1)}
          </label>
        ))}
      </fieldset>
      {account ? (
        <p>
          Your theme, sidebar and last project selection follow your account.
          Clearing local preferences removes saved views, archive markers and
          other browser settings. It keeps your account choices.
        </p>
      ) : (
        <p>
          Everyone using this browser profile shares these settings. Clearing
          removes saved views, archive markers and preferences for this data
          source.
        </p>
      )}
      <PreferenceSaveWarning />
      <button className="button" type="button" onClick={() => clear()}>
        Clear local preferences
      </button>
      {failed ? (
        <p role="alert">
          Preferences unavailable or not saved. Check browser storage.
        </p>
      ) : null}
    </>
  );
}
