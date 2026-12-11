import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "../../apps/server/dist/src/storage/database.js";
import {
  makeReceiptDeriver,
  provisionProject,
} from "../../apps/server/dist/src/storage/project-provisioning.js";

const { databasePath, request, configuration, latch, transitionId } =
  workerData;
const connection = openDatabase(databasePath);
const derive = makeReceiptDeriver(Buffer.alloc(32, 4));
const now = () => new Date("2026-07-28T10:00:00.000Z");

function hold() {
  parentPort.postMessage({ kind: "locked" });
  if (Atomics.wait(latch, 0, 0, 5_000) === "timed-out") {
    throw new Error("test worker timed out inside SQLite transaction");
  }
}

parentPort.on("message", (action) => {
  if (action === "close") {
    connection.close();
    parentPort.close();
    return;
  }
  try {
    if (action === "pause-holding") {
      connection
        .transaction(() => {
          connection
            .prepare(
              "UPDATE runtime_project_provision_control SET state='paused',transition_id=? WHERE singleton=1 AND state='ready' AND manifest_sha256=?",
            )
            .run(transitionId, configuration.manifestSha256);
          hold();
        })
        .immediate();
      parentPort.postMessage({ kind: "paused" });
      return;
    }
    const sign =
      action === "create-holding"
        ? (binding) => {
            hold();
            return derive(binding);
          }
        : derive;
    connection.pragma(
      action === "contend" ? "busy_timeout = 25" : "busy_timeout = 5000",
    );
    const result = provisionProject(
      connection,
      request,
      configuration,
      sign,
      now,
    );
    parentPort.postMessage({ kind: "result", result });
  } catch (error) {
    parentPort.postMessage({
      kind: error.kind ?? error.code ?? "unexpected_fixture_error",
    });
  }
});
parentPort.postMessage({ kind: "ready" });
