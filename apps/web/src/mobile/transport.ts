export interface MobileProfile {
  readonly accountKey: string;
  readonly expiresAt: string;
  readonly email: string;
  readonly instanceHost?: string;
  readonly versionName?: string;
  readonly versionCode?: number;
}
export interface MobileReply {
  status: number;
  body: string | null;
  headers: Record<string, string>;
}
export interface PushStatus {
  configured: boolean;
  supported: boolean;
  allowed: boolean;
  optedIn: boolean;
  registered: boolean;
}
export interface UpdateCandidate {
  version: string;
  versionCode: number;
  size: number;
}
export interface UpdateSnapshot {
  currentVersion: string;
  configured: boolean;
  candidate: UpdateCandidate | null;
  ready?: boolean;
}
export interface MobileBridge {
  probe(): Promise<void>;
  checkUpdate(input: { manual: boolean }): Promise<UpdateSnapshot>;
  downloadUpdate(): Promise<void>;
  cancelUpdate(): Promise<void>;
  installUpdate(): Promise<{ permissionNeeded: boolean }>;
  pushStatus(): Promise<PushStatus>;
  configurePush(input: { enabled: boolean }): Promise<{ registered: boolean }>;
  notificationSettings(): Promise<void>;
  pendingAlert(): Promise<{ id: string | null }>;
  finishAlert(input: { id: string }): Promise<void>;
  openDotmailSettings?(): Promise<void>;
  openWeb(target: import("./targets.js").EventTarget): Promise<void>;
  exitToBackground?(): Promise<void>;
  signIn(): Promise<void>;
  cancelLogin(): Promise<void>;
  getSession(): Promise<{
    profile: MobileProfile | null;
    pending: boolean;
    view?: string;
  }>;
  signOut(input: { all: boolean }): Promise<void>;
  request(input: {
    view: string;
    path: string;
    method: string;
    body: string | null;
    headers: Record<string, string>;
  }): Promise<MobileReply>;
  addListener(
    event: string,
    handler: (data?: unknown) => void,
  ): { remove(): Promise<void> };
}

export function mobileBridge(): MobileBridge {
  const runtime = (
    window as Window & {
      Capacitor?: { Plugins?: { SentryboxOperator?: MobileBridge } };
    }
  ).Capacitor;
  const bridge = runtime?.Plugins?.SentryboxOperator;
  if (!bridge) throw new Error("SentryBox Android bridge unavailable");
  return bridge;
}

const base = "https://localhost";
const supported = new Set(["accept", "content-type", "if-match"]);
const abort = () =>
  new DOMException("Private session no longer active", "AbortError");

export function createMobileTransport(
  bridge: Pick<MobileBridge, "request">,
  onUnauthorized: () => void,
  onConnectivity?: (online: boolean) => void,
) {
  let owner: string | null = null;
  let view: string | null = null;
  let epoch = 0;
  return {
    activate(accountKey: string, context = accountKey) {
      owner = accountKey;
      view = context;
      epoch++;
    },
    suspend() {
      owner = null;
      view = null;
      epoch++;
    },
    fetch: async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const current = epoch;
      const binding = view;
      if (!owner || !binding) throw abort();
      const url = new URL(input instanceof Request ? input.url : input, base);
      if (url.origin !== base || url.username || url.password || url.hash)
        throw new TypeError("Unexpected mobile request URL");
      const req = new Request(input instanceof Request ? input : url, init);
      const headers = Object.fromEntries(req.headers.entries());
      if (Object.keys(headers).some((name) => !supported.has(name)))
        throw new TypeError("Unsupported mobile request headers");
      req.signal.throwIfAborted();
      const body = req.body ? await req.text() : null;
      req.signal.throwIfAborted();
      if (current !== epoch || (req.method !== "GET" && !navigator.onLine))
        throw abort();
      let reply: MobileReply;
      try {
        reply = await bridge.request({
          view: binding,
          path: url.pathname + url.search,
          method: req.method,
          headers,
          body,
        });
      } catch (error) {
        if (current !== epoch) throw abort();
        req.signal.throwIfAborted();
        onConnectivity?.(false);
        throw error;
      }
      if (current !== epoch) throw abort();
      req.signal.throwIfAborted();
      if (reply.status >= 300 && reply.status < 400)
        throw new TypeError("Unexpected mobile redirect");
      onConnectivity?.(true);
      if (reply.status === 401) {
        owner = null;
        view = null;
        epoch++;
        onUnauthorized();
      }
      return new Response(reply.body, {
        status: reply.status,
        headers: reply.headers,
      });
    },
  };
}
