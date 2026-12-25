import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ProjectEntry } from "../api/project-contract.js";
import { useDotmail } from "../components/dotmail-context.js";
import { DotmailSettings } from "../components/dotmail-settings.js";
import type { OperatorContext } from "./account.js";
import { Glyph } from "./glyph.js";
import { Notifications } from "./notifications.js";
import { SettingTitle } from "./settings-row.js";

type Theme = "system" | "light" | "dark";

interface SettingsProps {
  context: OperatorContext;
  projects: readonly ProjectEntry[];
  updates: ReactNode;
  extra: ReactNode;
  theme: Theme;
  saveTheme(value: Theme): void;
  expandDot: boolean;
  openProjects(trigger: HTMLButtonElement): void;
  openHidden(): void;
  scopeLabel: string;
  hiddenCount: number;
}

function AccountCard({ profile, online, signOut }: OperatorContext) {
  const [confirmAll, setConfirmAll] = useState(false);
  const initials = profile.email
    .split("@")[0]!
    .split(/[._-]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <section className="sb-card">
      <h2>Account &amp; connection</h2>
      <div className="sb-profile">
        <span className="sb-avatar" aria-hidden="true">
          {initials}
        </span>
        <div>
          <bdi>{profile.email}</bdi>
          <div className="sb-instance" data-online={online}>
            <span>{online ? "Connected" : "Offline"}</span>
            {profile.instanceHost && <bdi>· {profile.instanceHost}</bdi>}
          </div>
        </div>
      </div>
      <div className="sb-signout">
        {confirmAll ? (
          <>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => setConfirmAll(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => void signOut(true)}
            >
              Confirm sign out everywhere
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => setConfirmAll(true)}
            >
              Sign out everywhere
            </button>
            <button
              type="button"
              className="sb-quiet"
              onClick={() => void signOut(false)}
            >
              <Glyph name="logout" size={17} />
              Sign out
            </button>
          </>
        )}
      </div>
    </section>
  );
}

export function Settings({
  context,
  projects,
  updates,
  extra,
  theme,
  saveTheme,
  expandDot,
  openProjects,
  openHidden,
  scopeLabel,
  hiddenCount,
}: SettingsProps) {
  const { profile, native, request, online } = context;
  return (
    <div className="sb-settings">
      <AccountCard {...context} />
      <section className="sb-card">
        <h2>Device &amp; triage preferences</h2>
        <button type="button" className="sb-pref sb-quiet" onClick={openHidden}>
          <span>
            Hidden issues on this device{" "}
            <small>
              {hiddenCount} hidden {hiddenCount === 1 ? "issue" : "issues"}
            </small>
          </span>
          <Glyph name="next" size={18} />
        </button>
        <button
          type="button"
          className="sb-pref sb-quiet"
          onClick={(event) => openProjects(event.currentTarget)}
        >
          Project scope <span className="sb-pref-value">{scopeLabel}</span>
          <Glyph name="next" size={18} />
        </button>
        <div className="sb-pref">
          Time format <span className="sb-pref-value">Relative (2d ago)</span>
        </div>
      </section>
      <section className="sb-card">
        <h2>About</h2>
        <div className="sb-pref">
          <Glyph name="box" size={21} />
          SentryBox Mobile{" "}
          {profile.versionName && (
            <span className="sb-pref-value">
              v{profile.versionName}
              {profile.versionCode !== undefined &&
                " (" + profile.versionCode + ")"}
            </span>
          )}
        </div>
      </section>
      <div className="sb-settings-list">
        <MobileDotSettings expanded={expandDot} />
        <Notifications
          native={native}
          fetch={request}
          online={online}
          projects={projects}
        />
        <section className="sb-theme-choice">
          <SettingTitle icon="theme" title="Theme" />
          <div role="group" aria-label="Theme">
            {(["system", "light", "dark"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={theme === value}
                onClick={() => saveTheme(value)}
              >
                {value[0]?.toUpperCase() + value.slice(1)}
              </button>
            ))}
          </div>
        </section>
        {updates}
        {extra}
      </div>
    </div>
  );
}

function MobileDotSettings({ expanded }: { expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  const state = useDotmail();
  const enter = useEffectEvent(() => state?.refresh());
  useLayoutEffect(() => enter(), []);
  const section = useRef<HTMLDetailsElement>(null);
  const resume = useRef(expanded);
  useLayoutEffect(() => {
    if (resume.current && section.current) {
      section.current.scrollIntoView?.({ block: "start" });
      resume.current = false;
    }
  }, [state?.owner]);
  if (!state?.owner) return null;
  return (
    <details
      ref={section}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <SettingTitle
          icon="mail"
          title="Dot integration"
          description={
            !open &&
            (state.owner.connection.connected
              ? "Gmail connected"
              : "Gmail disconnected")
          }
        />
      </summary>
      <DotmailSettings native />
    </details>
  );
}
