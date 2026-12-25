import {
  createContext,
  useEffectEvent,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  validRecipient,
  type Connection,
  type DotmailApi,
  type SettingsChange,
} from "../api/dotmail.js";

export interface MailOwner {
  api: DotmailApi;
  connection: Connection;
}
interface State {
  owner: MailOwner | null;
  busy: boolean;
  problem: string | null;
}
interface Notice {
  issueId: number;
  validator: string;
  bindingVersion: number | null;
  message: string | null;
}
interface Access extends State {
  notice: Notice | null;
  report: (value: Notice) => void;
  refresh(): void;
  change(command: SettingsChange | "connect"): void;
}
const Context = createContext<Access | null>(null);
export const useDotmail = () => useContext(Context);
export function useActiveMail() {
  const state = useDotmail();
  const c = state?.owner?.connection;
  return state &&
    !state.busy &&
    c?.connected &&
    c.enabled &&
    validRecipient(c.recipient)
    ? state.owner
    : null;
}

// A fresh grant may expose a different set of assignments. Discard any
// previously displayed instructions before painting the replacement view.
export function useDotRefresh(reload: () => void) {
  const mail = useActiveMail();
  const access = useDotmail();
  const enter = useEffectEvent(() => access?.refresh());
  useLayoutEffect(() => enter(), []);
  const previous = useRef(mail);
  const refresh = useEffectEvent(reload);
  useLayoutEffect(() => {
    if (mail && mail !== previous.current) refresh();
    previous.current = mail;
  }, [mail]);
}

export function DotmailProvider({
  api,
  online = true,
  openSettings,
  children,
}: {
  api: DotmailApi | undefined;
  online?: boolean;
  openSettings?: (() => Promise<void>) | undefined;
  children: ReactNode;
}) {
  const [state, setState] = useState<State>({
    busy: true,
    owner: null,
    problem: null,
  });
  const [notice, report] = useState<Notice | null>(null);
  const current = useRef<{
    controller: AbortController;
    writing: boolean;
  } | null>(null);
  const scope = useRef(api);
  const owner = state.owner?.api === api ? state.owner : null;
  async function run(command?: SettingsChange | "connect") {
    if (!api || !online || current.current || scope.current !== api) return;
    const request = new AbortController();
    current.current = { controller: request, writing: !!command };
    const { signal } = request;
    setState({ owner, busy: true, problem: null });
    let problem: string | null = null;
    try {
      if (command && owner) {
        try {
          const version = owner.connection.bindingVersion;
          if (command === "connect") {
            if (openSettings) await openSettings();
            else if (api.canConnect) {
              const url = await api.connect(version);
              if (url && !signal.aborted) window.location.assign(url);
            }
          } else await api.update(version, command);
        } catch {
          problem =
            command === "connect"
              ? "Could not open Gmail authorization."
              : "Settings change unconfirmed. Check the current settings.";
        }
      }
      // Reconcile even if the server saved the change but its response was lost.
      signal.throwIfAborted();
      const connection = await api.status(signal);
      if (!signal.aborted)
        setState({
          busy: false,
          owner: connection ? { api, connection } : null,
          problem,
        });
    } catch {
      if (!signal.aborted)
        setState({
          busy: false,
          owner: null,
          problem:
            "Could not verify the Gmail connection. Reopen settings to try again.",
        });
    } finally {
      if (current.current?.controller === request) current.current = null;
    }
  }
  const load = useEffectEvent(() => void run());
  useLayoutEffect(() => {
    if (!api || !online) return;
    scope.current = api;
    load();
    const resume = () => {
      if (document.hidden || current.current?.writing) return;
      // A read begun before the tab was hidden no longer proves access.
      // Let writes finish and reconcile themselves, even on focus changes.
      current.current?.controller.abort();
      current.current = null;
      load();
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      scope.current = undefined;
      current.current?.controller.abort();
      current.current = null;
    };
  }, [api, online]);
  return (
    <Context
      value={
        api && online
          ? {
              ...state,
              owner,
              notice,
              report,
              refresh: () => void run(),
              change: (command) => void run(command),
            }
          : null
      }
    >
      {children}
    </Context>
  );
}
