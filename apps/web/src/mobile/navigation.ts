export type MobileRoute =
  | { kind: "dashboard" }
  | { kind: "issues"; params?: string; depth?: number; openFilters?: boolean }
  | { kind: "views" }
  | { kind: "settings"; expandDot?: boolean }
  | {
      kind: "detail";
      project: string;
      issueId: number;
      eventId?: string;
      filters?: string;
      openAction?: "resolve" | "hide";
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
