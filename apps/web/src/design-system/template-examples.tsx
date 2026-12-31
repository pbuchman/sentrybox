// Dev-only scenarios. No requests, persistent preferences or operator actions.
import { useState } from "react";
import { Action, Chip, EnvironmentBadge, SeverityBadge } from "./controls.js";
import { Checkbox, EmptyState, ErrorState, TextField } from "./patterns.js";
import {
  ActionSheet,
  AuthenticationScreen,
  CollectionScreen,
  ConfirmationDialog,
  DashboardMetric,
  DashboardScreen,
  DetailScreen,
  DiagnosticScreen,
  FormScreen,
  FormSection,
  SelectionSheet,
  SettingsNavigation,
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsSwitch,
} from "./templates.js";

function Dashboard() {
  const [updates, setUpdates] = useState(0);
  return (
    <DashboardScreen
      title="Dashboard"
      description="Checkout · Production"
      actions={
        <Action intent="refresh" onClick={() => setUpdates((n) => n + 1)}>
          Refresh
        </Action>
      }
      status={
        <output>
          {updates ? "Refresh completed · " + updates : "Updated just now"}
        </output>
      }
      metrics={
        <>
          <DashboardMetric value={3} label="open issues · All time" />
          <DashboardMetric value={1} label="new issue · Last 24 hours" />
          <DashboardMetric value={0} label="reopened issues · Last 24 hours" />
          <DashboardMetric value={28} label="events · Last 24 hours" />
        </>
      }
    >
      <h2>Recent issue</h2>
      <p>Payment declined · #319</p>
    </DashboardScreen>
  );
}

function Collection() {
  const [resolved, select] = useState(false);
  return (
    <CollectionScreen
      title="Issues"
      filters={
        <Chip selected={resolved} onClick={() => select(!resolved)}>
          Resolved only
        </Chip>
      }
    >
      {resolved ? (
        <EmptyState>No resolved issues in Checkout.</EmptyState>
      ) : (
        <ul>
          <li>
            <SeverityBadge level="Error" /> Payment declined · #319
          </li>
          <li>
            <SeverityBadge level="Warning" /> Retry limit reached · #320
          </li>
        </ul>
      )}
    </CollectionScreen>
  );
}

function Settings() {
  const [alerts, toggle] = useState(true);
  const [details, expand] = useState(false);
  return (
    <SettingsScreen
      title="Settings"
      navigation={
        <SettingsNavigation
          title="Account details"
          description="Show or hide your instance name"
          onClick={() => expand(!details)}
        />
      }
    >
      {details && (
        <SettingsSection title="Account">
          <SettingsRow title="Instance">demo.example</SettingsRow>
        </SettingsSection>
      )}
      <SettingsSection
        title="Notifications"
        description="Choose when this device receives alerts."
      >
        <SettingsSwitch
          title="Alert on regressions"
          description="When a resolved issue returns"
          checked={alerts}
          onChange={toggle}
        />
        <SettingsRow title="Environment">
          <EnvironmentBadge name="Production" />
        </SettingsRow>
      </SettingsSection>
    </SettingsScreen>
  );
}

function Form() {
  const [saved, report] = useState("");
  return (
    <FormScreen
      title="Save view"
      onSubmit={(event) => {
        const name = new FormData(event.currentTarget).get("name");
        report("Saved locally in this example · " + String(name));
      }}
      status={saved && <output>{saved}</output>}
      actions={
        <Action intent="save" type="submit">
          Save view
        </Action>
      }
    >
      <FormSection title="View details">
        <TextField
          name="name"
          label="Name"
          defaultValue="Checkout failures"
          required
        />
        <Checkbox label="Include search text" name="include" />
      </FormSection>
    </FormScreen>
  );
}

function Authentication() {
  const [expired, setExpired] = useState(true);
  return (
    <AuthenticationScreen
      title="Sign in to SentryBox"
      status={expired && <ErrorState>Your session expired.</ErrorState>}
      actions={
        expired && (
          <Action intent="retry" onClick={() => setExpired(false)}>
            Try again
          </Action>
        )
      }
    >
      <p>
        {expired
          ? "Use your operator account."
          : "This example stops before opening the sign-in provider."}
      </p>
    </AuthenticationScreen>
  );
}

const screens = {
  DashboardScreen: Dashboard,
  CollectionScreen: Collection,
  DetailScreen: () => (
    <DetailScreen
      title="Payment declined"
      description="Checkout · #319"
      aside={<EnvironmentBadge name="Production" />}
    >
      <h2>Selected occurrence</h2>
      <p>PaymentError · Card declined</p>
    </DetailScreen>
  ),
  SettingsScreen: Settings,
  FormScreen: Form,
  DiagnosticScreen: () => (
    <DiagnosticScreen
      title="Stack trace"
      aside={<p>Checkout · release 2.4.0</p>}
    >
      <pre tabIndex={0} role="region" aria-label="Application frames">
        <code>
          {"submitOrder (checkout.ts:183)\nhandleSubmit (cart.ts:62)"}
        </code>
      </pre>
    </DiagnosticScreen>
  ),
  AuthenticationScreen: Authentication,
};

function Overlays() {
  const [overlay, open] = useState<
    "selection" | "action" | "confirmation" | null
  >(null);
  const [draft, setDraft] = useState(false);
  const [saved, save] = useState(false);
  const [message, report] = useState("");
  const close = () => open(null);
  return (
    <>
      <div className="ds-example-row">
        <Action
          intent="secondary"
          onClick={() => {
            setDraft(saved);
            open("selection");
          }}
        >
          SelectionSheet
        </Action>
        <Action intent="secondary" onClick={() => open("action")}>
          ActionSheet
        </Action>
        <Action intent="secondary" onClick={() => open("confirmation")}>
          ConfirmationDialog
        </Action>
      </div>
      {overlay === "selection" && (
        <SelectionSheet
          title="Issue filters"
          onClose={close}
          actions={
            <Action
              intent="apply-filters"
              onClick={() => {
                save(draft);
                report(
                  draft ? "Showing hidden issues." : "Hidden issues excluded.",
                );
                close();
              }}
            >
              Apply filters
            </Action>
          }
        >
          <Checkbox
            label="Include hidden issues"
            checked={draft}
            onChange={(event) => setDraft(event.currentTarget.checked)}
          />
        </SelectionSheet>
      )}
      {overlay === "action" && (
        <ActionSheet title="View options" onClose={close}>
          <Action
            intent="open"
            onClick={() => {
              report("Opened Checkout failures.");
              close();
            }}
          >
            Open view
          </Action>
          <Action
            intent="secondary"
            onClick={() => {
              report("Selected the view name.");
              close();
            }}
          >
            Select view name
          </Action>
        </ActionSheet>
      )}
      {overlay === "confirmation" && (
        <ConfirmationDialog
          title="Resolve issue #319?"
          onClose={close}
          confirmLabel="Resolve issue"
          onConfirm={() => {
            report("Resolved the example issue.");
            close();
          }}
        >
          <p>This affects all retained occurrences of Checkout #319.</p>
        </ConfirmationDialog>
      )}
      <output>{message}</output>
    </>
  );
}

export function TemplateExamples() {
  const [name, select] = useState<keyof typeof screens>("DashboardScreen");
  const Screen = screens[name];
  return (
    <section className="ds-example-group" id="templates">
      <h2>Screen templates</h2>
      <label className="ds-field">
        Screen template
        <select
          value={name}
          onChange={(event) =>
            select(event.currentTarget.value as keyof typeof screens)
          }
        >
          {Object.keys(screens).map((screen) => (
            <option key={screen}>{screen}</option>
          ))}
        </select>
      </label>
      <Screen />
      <h2>Sheets and confirmation</h2>
      <Overlays />
    </section>
  );
}
