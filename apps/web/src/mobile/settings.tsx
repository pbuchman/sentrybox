import { Action, Chip } from "../design-system/controls.js";
import {
  SettingsScreen,
  SettingsSection,
  SettingsNavigation,
  SettingsRow,
} from "../design-system/templates.js";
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
    <SettingsSection title="Account &amp; connection">
      <div className="sb-profile">
        <span className="sb-avatar" aria-hidden="true">
          {initials}
        </span>
        <div>
          <bdi>{profile.email}</bdi>
          <div className="sb-instance" data-online={online}>
            <span>{online ? "Connected" : "Offline"}</span>
            {profile.instanceHost && <bdi>{profile.instanceHost}</bdi>}
          </div>
        </div>
      </div>
      <div className="sb-signout">
        {confirmAll ? (
          <>
            <Action intent="cancel" onClick={() => setConfirmAll(false)}>
              Cancel
            </Action>
            <Action intent="delete" onClick={() => void signOut(true)}>
              Confirm sign out everywhere
            </Action>
          </>
        ) : (
          <>
            <Action intent="secondary" onClick={() => setConfirmAll(true)}>
              Sign out everywhere
            </Action>
            <Action intent="secondary" onClick={() => void signOut(false)}>
              <Glyph name="logout" size={17} />
              Sign out
            </Action>
          </>
        )}
      </div>
    </SettingsSection>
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
    <SettingsScreen title={null} aria-label="Settings">
      <AccountCard {...context} />
      <SettingsSection title="Device &amp; triage preferences">
        <SettingsNavigation
          title="Hidden issues on this device"
          description={
            hiddenCount +
            (hiddenCount === 1 ? " hidden issue" : " hidden issues")
          }
          onClick={openHidden}
        />
        <SettingsNavigation
          title="Project scope"
          description={scopeLabel}
          onClick={(event) => openProjects(event.currentTarget)}
        />
        <SettingsRow title="Time format" description="Relative (2d ago)" />
      </SettingsSection>
      <SettingsSection title="About">
        <SettingsRow
          title="SentryBox Mobile"
          icon={<Glyph name="box" size={21} />}
          description={
            profile.versionName && (
              <>
                v{profile.versionName}
                {profile.versionCode !== undefined &&
                  " (" + profile.versionCode + ")"}
              </>
            )
          }
        />
      </SettingsSection>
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
              <Chip
                key={value}
                selected={theme === value}
                onClick={() => saveTheme(value)}
              >
                {value[0]?.toUpperCase() + value.slice(1)}
              </Chip>
            ))}
          </div>
        </section>
        {updates}
        {extra}
      </div>
    </SettingsScreen>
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
