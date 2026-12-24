import type { AgentStatus } from "../api/agent-queue.js";

export type MobileRoute =
  | { kind: "dashboard" }
  | { kind: "issues"; params?: string; depth?: number }
  | {
      kind: "queue";
      params?: string;
      page?: { initialStatus: AgentStatus | ""; initialAfter: number };
    }
  | { kind: "views" }
  | { kind: "settings" }
  | {
      kind: "detail";
      project: string;
      issueId: number;
      eventId?: string;
      taskId?: number;
      filters?: string;
    };
export interface ReturnPoint {
  route: MobileRoute;
  scroll: number;
}

export function createReadLane() {
  let request: AbortController | undefined;
  const cancel = () => {
    request?.abort();
    request = undefined;
  };
  return {
    cancel,
    begin() {
      cancel();
      const token = new AbortController();
      request = token;
      return {
        signal: token.signal,
        current: () => request === token && !token.signal.aborted,
      };
    },
  };
}
