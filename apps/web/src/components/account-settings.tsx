import {
  ConfirmationDialog,
  SettingsScreen,
  SettingsSection as Section,
  SettingsRow,
  FormSection,
  FormActions,
} from "../design-system/templates.js";
import { Radio } from "../design-system/patterns.js";
import { Action, Chip, IconButton } from "../design-system/controls.js";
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
      <SettingsScreen
        title={
          <span id="settings-title">
            {account ? "Settings" : "Preferences"}
          </span>
        }
        actions={
          <IconButton
            type="button"
            aria-label="Close settings"
            onClick={onClose}
          >
            <Icon name="close" />
          </IconButton>
        }
        navigation={
          account ? (
            <nav aria-label="Settings sections">
              {(Object.keys(sections) as SettingsSection[])
                .filter((key) => key !== "dot" || mail?.owner)
                .map((key) => (
                  <Chip
                    type="button"
                    selected={active === key}
                    key={key}
                    onClick={() => setActive(key)}
                  >
                    {sections[key]}
                  </Chip>
                ))}
            </nav>
          ) : null
        }
      >
        {active === "account" ? (
          account?.viewer ? (
            <Section title="Account">
              <SettingsRow
                title={account.viewer.name || account.viewer.email}
                description={
                  account.viewer.name ? account.viewer.email : undefined
                }
              />
            </Section>
          ) : (
            <p>
              Account details unavailable. Sign in again to refresh your
              profile.
            </p>
          )
        ) : null}
        {active === "dot" && <DotmailSettings />}
        {active === "preferences" ? <Preferences /> : null}
        {active === "sessions" && account ? (
          <Sessions onConfirm={() => void account.logout(true)} />
        ) : null}
      </SettingsScreen>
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
    <Section title="Current session">
      <p>
        Use <strong>Log out</strong> in the account menu to end only this
        session.
      </p>
      <p>
        Logging out everywhere ends all SentryBox sessions for this account. It
        does not sign you out of Google.
      </p>
      <Action
        intent="secondary"
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        onClick={open}
      >
        Log out everywhere
      </Action>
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
          <IconButton
            type="button"
            aria-label="Close confirmation"
            onClick={dismiss}
          >
            <Icon name="close" />
          </IconButton>
        </div>
        <FormActions>
          <Action intent="cancel" type="button" ref={cancel} onClick={dismiss}>
            Cancel
          </Action>
          <Action
            intent="delete"
            type="button"
            onClick={(event) => {
              if (event.detail < 2) onConfirm();
            }}
          >
            Log out everywhere
          </Action>
        </FormActions>
      </dialog>
    </Section>
  );
}

export function PreferenceSaveWarning() {
  const { retryAccountSave } = usePreferences();
  if (!retryAccountSave) return null;
  return (
    <div className="storage-warning" role="alert">
      Preferences not saved{" "}
      <Action intent="retry" type="button" onClick={retryAccountSave}>
        Retry
      </Action>
    </div>
  );
}

function Preferences() {
  const account = useContext(AccountContext);
  const { prefs, change, failed, clear, library } = usePreferences();
  const [confirming, setConfirming] = useState(false);
  const cleared = library.enabled
    ? "Clearing local preferences removes archive markers and other browser settings. Shared views and favourites stay on your account."
    : account
      ? "Clearing local preferences removes saved views, archive markers and other browser settings. It keeps your account choices."
      : "Clearing removes saved views, archive markers and preferences for this data source in this browser profile.";
  const scopeNotice = account
    ? cleared +
      " Your project selection and any separate copy of older views for import are kept."
    : cleared;
  return (
    <>
      <FormSection title="Theme">
        {(["system", "light", "dark"] as const).map((theme) => (
          <Radio
            key={theme}
            label={theme.charAt(0).toUpperCase() + theme.slice(1)}
            name="theme"
            checked={prefs.theme === theme}
            onChange={() => change({ theme })}
          />
        ))}
      </FormSection>
      <Section title="Local preferences">
        {account ? (
          <p>
            Your theme and sidebar follow your account.{" "}
            {account.localScope
              ? "This browser remembers your project selection."
              : "Your last project selection follows your account."}{" "}
            {scopeNotice}
          </p>
        ) : (
          <p>
            Everyone using this browser profile shares these settings.{" "}
            {scopeNotice}
          </p>
        )}
        <PreferenceSaveWarning />
        <Action
          intent="reset"
          type="button"
          aria-haspopup="dialog"
          onClick={() => setConfirming(true)}
        >
          Clear local preferences
        </Action>
        {confirming && (
          <ConfirmationDialog
            title="Clear local preferences?"
            confirmLabel="Confirm clearing"
            destructive
            onClose={() => setConfirming(false)}
            onConfirm={() => {
              clear();
              setConfirming(false);
            }}
          >
            <p>{scopeNotice}</p>
          </ConfirmationDialog>
        )}
        {failed ? (
          <p role="alert">
            Preferences unavailable or not saved. Check browser storage.
          </p>
        ) : null}
      </Section>
    </>
  );
}
