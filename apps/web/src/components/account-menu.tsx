import { NativeButton } from "../design-system/controls.js";
import { createContext, useContext, useRef, useState } from "react";
import type { Viewer } from "../api/session.js";
import { AccountSettings, type SettingsSection } from "./account-settings.js";
import { Icon } from "./icons.js";
import { ShortcutHelp } from "./shortcut-help.js";

export const AccountContext = createContext<{
  viewer: Viewer | null;
  localScope: boolean;
  logout: (all: boolean) => Promise<void>;
} | null>(null);

function Avatar({ viewer }: { viewer: Viewer | null }) {
  const [failed, setFailed] = useState(false);
  const words = (viewer?.name ?? viewer?.email.split("@")[0] ?? "")
    .trim()
    .split(/\s+/u);
  const initials = [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => Array.from(word ?? "")[0])
    .join("")
    .toUpperCase();
  return (
    <span className="account-avatar" aria-hidden="true">
      {!failed &&
      viewer?.picture?.startsWith("https://lh3.googleusercontent.com/") ? (
        <img
          src={viewer.picture}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        initials || <Icon name="more" size={18} />
      )}
    </span>
  );
}

export function AccountMenu() {
  const account = useContext(AccountContext);
  const menu = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<SettingsSection | null>(null);

  function closeMenu() {
    const panel = menu.current;
    if (!panel) return;
    if (typeof panel.close === "function") panel.close();
    else panel.open = false;
  }
  function showSettings(next: SettingsSection) {
    closeMenu();
    setSection(next);
  }
  return (
    <>
      {account ? (
        <>
          <NativeButton
            className="account-trigger"
            type="button"
            aria-haspopup="dialog"
            title="Account menu"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              const panel = menu.current!;
              if (typeof panel.showModal === "function") panel.showModal();
              else panel.open = true;
            }}
          >
            <span className="sr-only">Account menu</span>{" "}
            <Avatar key={account.viewer?.picture} viewer={account.viewer} />
            <span id="account-name">
              {account.viewer?.name ?? account.viewer?.email ?? "Account"}
            </span>
            <Icon name="chevron" size={16} />
          </NativeButton>
          <dialog
            ref={menu}
            className="preference-dialog account-menu"
            aria-label="Account menu"
            onClick={(event) => {
              if (event.target === event.currentTarget) closeMenu();
            }}
          >
            <div>
              <NativeButton
                type="button"
                onClick={() => showSettings("account")}
              >
                Settings
              </NativeButton>
              <NativeButton
                type="button"
                onClick={() => showSettings("preferences")}
              >
                Appearance
              </NativeButton>
              <NativeButton
                type="button"
                onClick={() => {
                  closeMenu();
                  help.current?.showModal();
                }}
              >
                Keyboard shortcuts
                <kbd aria-hidden="true">?</kbd>
              </NativeButton>
              <NativeButton
                type="button"
                onClick={() => {
                  closeMenu();
                  void account.logout(false);
                }}
              >
                Log out
              </NativeButton>
            </div>
          </dialog>
          <ShortcutHelp dialogRef={help} />
        </>
      ) : (
        <>
          <ShortcutHelp />
          <NativeButton
            className="rail-tool"
            type="button"
            aria-label="Appearance"
            aria-haspopup="dialog"
            title="Appearance"
            onClick={() => showSettings("preferences")}
          >
            <Icon name="appearance" size={18} />
            <span>Appearance</span>
          </NativeButton>
        </>
      )}
      {section ? (
        <AccountSettings section={section} onClose={() => setSection(null)} />
      ) : null}
    </>
  );
}
