import { useContext, useLayoutEffect, useRef, useState } from "react";
import { usePreferences } from "../preferences.js";
import { AccountContext } from "./account-menu.js";
import { Icon } from "./icons.js";

const sections = {
  account: "Account",
  preferences: "Preferences",
  sessions: "Sessions",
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
  const [active, setActive] = useState(section);
  const panel = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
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
      onClose={onClose}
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
          {(Object.keys(sections) as SettingsSection[]).map((key) => (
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
      {active === "preferences" ? <Preferences /> : null}
      {active === "sessions" && account ? (
        <button
          className="button"
          type="button"
          onClick={() => void account.logout(true)}
        >
          Log out everywhere
        </button>
      ) : null}
    </dialog>
  );
}

function Preferences() {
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
      <p>
        Everyone using this browser profile shares these settings. Clearing
        removes saved views, archive markers and preferences for this data
        source.
      </p>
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
