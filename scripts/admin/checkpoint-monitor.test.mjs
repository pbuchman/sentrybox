import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const control = new URL("../../deploy/home-dev/", import.meta.url);
const read = (file) => readFileSync(new URL(file, control), "utf8");
const current = "1.2.1798000000000000000";
const old = "1.1.1797900000000000000";
const scrubJob = "11 sentrybox-backup.service start running";
const restoreJob = "12 sentrybox-restore-test.service start running";

test("only committed replacements queue the ordered scrub and isolated restore", () => {
  const script = read("deploy.sh");
  const queue = "systemctl --no-block start sentrybox-backup.service";
  assert.equal(script.split(queue).length, 2);
  assert.ok(script.indexOf(queue) > script.indexOf("\ndeployment_committed=1"));
  assert.match(
    script,
    /if \[\[ -f "\$\{predeploy_backup\}" \]\]; then\s+systemctl --no-block start/,
  );
  const unit = read("sentrybox-backup.service");
  assert.match(
    unit,
    /^After=.*sentrybox-deploy\.service .*sentrybox-restore-test\.service/m,
  );
  assert.match(unit, /^OnSuccess=sentrybox-restore-test\.service$/m);
  assert.match(
    read("sentrybox-restore-test.service"),
    /^After=.*sentrybox-deploy\.service/m,
  );
  assert.match(
    read("sentrybox-backup.timer"),
    /^Unit=sentrybox-backup\.service$/m,
  );
});

// Run the actual monitor, replacing only host access and command responses.
function check(
  t,
  {
    identity = current,
    scrub = old,
    restore = old,
    jobs = "",
    age = 0,
    result = "success",
    reason = "none",
    attempt = "success",
    ready = 200,
    checkedAge = 0,
  } = {},
) {
  const root = mkdtempSync("/tmp/sentrybox-monitor-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = join(root, "var/lib/sentrybox-deploy");
  const now = 1798000000 + age;
  copyFileSync(new URL("monitor.sh", control), join(root, "monitor.sh"));
  writeFileSync(
    join(root, "common.sh"),
    read("common.sh") +
      `
error_hub_read_state() { ERROR_HUB_STATE_PRIVATE_ORIGIN=https://example.invalid; ERROR_HUB_STATE_GENERATION=""; }
error_hub_require_root_private_directory() { :; }
error_hub_require_root_private_file() { :; }
error_hub_require_probe_header() { :; }
error_hub_publish_root_private_file() { mv "$1" "$2"; }
error_hub_checkpoint_identity() { echo "$IDENTITY"; }
systemctl() { echo "$JOBS"; }
date() { echo "$NOW"; }
logger() { cat; }
stat() { wc -c <"$3" | tr -d ' '; }
curl() {
  if [[ "$*" != *--header* ]]; then echo 401
  elif [[ "$*" == *health/ready ]]; then echo "$READY"
  else
    cat <<'METRICS'
sentrybox_storage_physical_bytes 1
sentrybox_retention_last_run{outcome="success"} 1
sentrybox_retention_last_run{outcome="failure"} 0
sentrybox_outbox_deliveries{state="dead_letter"} 0
sentrybox_ingest_http_responses_total{status="429"} 0
sentrybox_ingest_http_responses_total{status="503"} 0
METRICS
  fi
}
`,
  );
  mkdirSync(state, { recursive: true });
  writeFileSync(
    join(state, "backup.state"),
    `VERSION=2
CHECKED_AT_EPOCH=${now - checkedAge}
SNAPSHOT_ID=${scrub}
EXTERNAL_STATUS=disabled_degraded
EXTERNAL_REASON=no_external_target
LOCAL_SCRUB_STATUS=${result}
LOCAL_SCRUB_REASON=${reason}
`,
  );
  writeFileSync(
    join(state, "restore-test.success"),
    `success ${now} ${restore}\n`,
  );
  writeFileSync(
    join(state, "restore-test.attempt"),
    `${attempt} ${now} ${attempt === "success" ? restore : identity}\n`,
  );
  const run = spawnSync("bash", [join(root, "monitor.sh")], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      ERROR_HUB_TEST_MODE: "1",
      ERROR_HUB_TEST_ROOT: root,
      NOW: String(now),
      IDENTITY: identity,
      JOBS: jobs,
      READY: String(ready),
    },
  });
  const alerts = run.stdout.match(/^SENTRYBOX_ALERTS=(.+)$/m)?.[1];
  assert.ok(alerts, run.stderr || run.stdout);
  assert.equal(
    run.stdout.match(/^SENTRYBOX_SCRUB_EPOCH=(.+)$/m)?.[1],
    String(now - checkedAge),
  );
  assert.equal(run.status, alerts === "none" ? 0 : 1, run.stderr);
  return [
    alerts,
    run.stdout.match(/^SENTRYBOX_VERIFICATION_PENDING=(.+)$/m)?.[1],
  ];
}

test("pending is observable only for bounded live work, including a daily scrub", (t) => {
  assert.deepEqual(check(t, { jobs: scrubJob.replace("running", "waiting") }), [
    "none",
    "scrub",
  ]);
  assert.deepEqual(
    check(t, { jobs: restoreJob, scrub: current, attempt: "running" }),
    ["none", "restore"],
  );
  assert.deepEqual(check(t, { scrub: current, restore: current }), [
    "none",
    "none",
  ]);
  const daily = {
    jobs: scrubJob,
    identity: old,
    result: "failure",
    reason: "scrub_incomplete",
    scrub: "unknown",
  };
  assert.deepEqual(check(t, daily), ["none", "scrub"]);
  assert.equal(
    check(t, { ...daily, checkedAge: 1801 })[0],
    "backup_scrub_failed",
  );
  assert.equal(check(t, { ...daily, jobs: "" })[0], "backup_scrub_failed");
});

test("missing jobs, unknown identities, genuine failures and deadlines alert", (t) => {
  const missing = "backup_scrub_unverified,restore_test_unverified";
  assert.equal(check(t)[0], missing);
  assert.equal(check(t, { identity: "unknown", jobs: scrubJob })[0], missing);
  assert.equal(check(t, { jobs: scrubJob, age: 4501 })[0], missing);
  assert.equal(
    check(t, { jobs: restoreJob, scrub: current, age: 2701 })[0],
    "restore_test_unverified",
  );
  assert.match(
    check(t, {
      jobs: scrubJob,
      reason: "retained_scrub_failed",
      result: "failure",
    })[0],
    /backup_scrub_failed/,
  );
  assert.equal(
    check(t, { jobs: restoreJob, scrub: current, attempt: "failure" })[0],
    "restore_test_failed",
  );
  assert.equal(check(t, { jobs: scrubJob, ready: 503 })[0], "readiness_failed");
});
