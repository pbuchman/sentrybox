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
  DotmailError,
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
interface Access extends State {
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
    !state.problem &&
    c?.connected &&
    c.mode === "active"
    ? state.owner
    : null;
}

// Scope all settings reads and commands to one authenticated console. Cancel
// reads on change and ignore late results, including the consent redirect.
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
  const current = useRef<AbortController | null>(null);
  // Never reuse a previous session's response while its replacement is
  // loading, even when both viewers present the same name and email.
  const owner = state.owner?.api === api ? state.owner : null;
  async function run(command?: SettingsChange | "connect") {
    if (!api || !online || current.current) return;
    const request = new AbortController();
    current.current = request;
    const { signal } = request;
    setState({ owner, busy: true, problem: null });
    try {
      const c = owner?.connection;
      if (command === "connect") {
        if (!c) throw new Error("Missing connection.");
        if (openSettings) await openSettings();
        else if (c.canConnect) {
          const url = await api.connect(c.bindingVersion);
          if (!signal.aborted) window.location.assign(url);
        }
        if (!signal.aborted) setState((old) => ({ ...old, busy: false }));
        return;
      }
      const connection =
        command && c
          ? await api.update(c.bindingVersion, command)
          : await api.status(signal);
      if (!signal.aborted)
        setState({
          busy: false,
          owner: connection ? { api, connection } : null,
          problem: null,
        });
    } catch (error) {
      if (signal.aborted) return;
      const problem =
        error instanceof DotmailError && error.status === 429
          ? "Wait one minute before sending another test."
          : command === "test"
            ? "Test unconfirmed. Refresh and check Gmail and Dotmail before trying again."
            : command === "connect"
              ? "Could not open Gmail authorization. Refresh and try again."
              : command
                ? "Settings change unconfirmed. Refresh the connection to check the current mode."
                : "Could not verify the connection.";
      setState((old) => ({
        busy: false,
        owner:
          error instanceof DotmailError && error.status === 403
            ? null
            : old.owner,
        problem,
      }));
    } finally {
      if (current.current === request) current.current = null;
    }
  }
  const load = useEffectEvent(() => void run());
  // The account boundary keys this provider. Changing API or connectivity
  // also invalidates any settings command still waiting for a response.
  useLayoutEffect(() => {
    if (!api || !online) return;
    load();
    return () => {
      current.current?.abort();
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
