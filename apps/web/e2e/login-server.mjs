import { createServer } from "node:http";
import { URL } from "node:url";
import { renderLogin } from "../../server/src/auth/login.ts";

export function startLoginServer() {
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, "http://127.0.0.1");
    if (pathname === "/auth/google/start") {
      // Stop at the outgoing request. Never contact an identity provider.
      response.writeHead(200, { "Content-Type": "text/plain" }).end();
      return;
    }
    const state = searchParams.get("state");
    if (
      pathname !== "/login" ||
      !["start", "denied", "expired", "unavailable"].includes(state)
    ) {
      response.writeHead(404).end();
      return;
    }
    response
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(renderLogin(state, searchParams.get("next") ?? "/"));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({
        origin: "http://127.0.0.1:" + server.address().port,
        close: () => server.close(),
      }),
    );
  });
}
