#!/usr/bin/env bats

setup() {
  repository_root="$(cd "${BATS_TEST_DIRNAME}/../../.." && pwd)"
  fixture_root="$(mktemp -d "${BATS_TEST_TMPDIR}/backup-retention.XXXXXX")"
  export ERROR_HUB_TEST_ROOT="${fixture_root}"
  export ERROR_HUB_TEST_MODE=1
  export ERROR_HUB_RUNTIME_UID=1000
  export ERROR_HUB_RUNTIME_GID=1000
  export PATH="${fixture_root}/bin:${PATH}"
  export ERROR_HUB_MONITOR_LOG="${fixture_root}/monitor.log"

  mkdir -p \
    "${fixture_root}/bin" \
    "${fixture_root}/var/lib/sentrybox/backups"
  install -d -o 0 -g 0 -m 0700 \
    "${fixture_root}/var/lib/sentrybox-deploy"
  cat >"${fixture_root}/var/lib/sentrybox-deploy/current.env" <<'EOF'
ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ERROR_HUB_PRIVATE_ORIGIN=https://home-dev.example.ts.net:8443
ERROR_HUB_DEPLOYED_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
EOF
  chown 0:0 "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/current.env"

  install -d -m 0700 "${fixture_root}/etc/sentrybox" "${fixture_root}/etc/sentrybox/probes"
  export ERROR_HUB_TEST_MONITOR_HEADER="${fixture_root}/etc/sentrybox/probes/monitor.header"
  printf 'Authorization: Bearer %043d\n' 0 >"${ERROR_HUB_TEST_MONITOR_HEADER}"
  chmod 0600 "${ERROR_HUB_TEST_MONITOR_HEADER}"
  cat >"${fixture_root}/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == "--disable" && "$*" == *"--noproxy * "* && "$*" != *"--location"* ]] || exit 64
path="${*: -1}"
path="${path#https://home-dev.example.ts.net:8443}"
if [[ "$*" != *"--header "* ]]; then
  printf 'anonymous %s\n' "${path}" >>"${ERROR_HUB_TEST_ROOT}/requests"
  [[ "$*" == *"--output /dev/null"* && "$*" == *"--write-out %{http_code}"* ]] || exit 64
  case "${path}" in
    /health/ready) printf '%s' "${ERROR_HUB_FAKE_ANON_READY:-401}" ;;
    /metrics) printf '%s' "${ERROR_HUB_FAKE_ANON_METRICS:-401}" ;;
    *) exit 64 ;;
  esac
  exit "${ERROR_HUB_FAKE_ANON_EXIT:-0}"
fi
printf 'authenticated %s\n' "${path}" >>"${ERROR_HUB_TEST_ROOT}/requests"
[[ "$*" == *"--header @${ERROR_HUB_TEST_MONITOR_HEADER} "* ]] || exit 64
case "${*: -1}" in
  */health/ready)
    printf '%s\n' "${ERROR_HUB_FAKE_READY_STATUS:-200}"
    ;;
  */metrics)
    max_filesize=''
    while (( $# > 0 )); do
      case "$1" in
        --max-filesize)
          max_filesize="$2"
          shift 2
          ;;
        *) shift ;;
      esac
    done
    [[ "${max_filesize}" == 262144 ]] || exit 64
    if [[ "${ERROR_HUB_FAKE_METRICS_OVERSIZED:-0}" == 1 ]]; then
      head -c 262145 /dev/zero | tr '\0' x
      exit 63
    fi
    cat "${ERROR_HUB_FAKE_METRICS}"
    ;;
  *)
    exit 64
    ;;
esac
EOF
  cat >"${fixture_root}/bin/logger" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cat >>"${ERROR_HUB_MONITOR_LOG}"
EOF
  chmod +x "${fixture_root}/bin/curl" "${fixture_root}/bin/logger"
}

teardown() {
  rm -rf "${fixture_root}"
}

write_metrics() {
  local physical_bytes="$1"
  local retention_failures="$2"
  local last_success="$3"
  local last_failure="$4"
  local dead_letters="$5"
  local responses_429="$6"
  local responses_503="$7"
  export ERROR_HUB_FAKE_METRICS="${fixture_root}/metrics"
  printf '%s\n' \
    "sentrybox_storage_physical_bytes ${physical_bytes}" \
    "sentrybox_retention_runs_total{outcome=\"failure\"} ${retention_failures}" \
    "sentrybox_retention_last_run{outcome=\"success\"} ${last_success}" \
    "sentrybox_retention_last_run{outcome=\"failure\"} ${last_failure}" \
    "sentrybox_outbox_deliveries{state=\"dead_letter\"} ${dead_letters}" \
    "sentrybox_ingest_http_responses_total{status=\"429\"} ${responses_429}" \
    "sentrybox_ingest_http_responses_total{status=\"503\"} ${responses_503}" \
    >"${ERROR_HUB_FAKE_METRICS}"
}

fixture_checkpoint_identity() {
  local file="${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  if [[ ! -e "${file}" ]]; then
    printf 'fixture data\n' >"${file}"
    chmod 0600 "${file}"
  fi
  /usr/bin/python3 -I -c 'import os, sys; s=os.stat(sys.argv[1]); print(f"{s.st_dev}.{s.st_ino}.{s.st_ctime_ns}")' "${file}"
}

write_restore_success() {
  local marker="${fixture_root}/var/lib/sentrybox-deploy/restore-test.success"
  printf 'success %s %s\n' "${1:-$(date +%s)}" "$(fixture_checkpoint_identity)" >"${marker}"
  chmod 0600 "${marker}"
  cp -p "${marker}" "${fixture_root}/var/lib/sentrybox-deploy/restore-test.attempt"
}

write_backup_degraded_state() {
  local checked_at="${1:-$(date +%s)}"
  local state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  printf '%s\n' \
    'VERSION=2' \
    "SNAPSHOT_ID=$(fixture_checkpoint_identity)" \
    "CHECKED_AT_EPOCH=${checked_at}" \
    'EXTERNAL_STATUS=disabled_degraded' \
    'EXTERNAL_REASON=no_external_target' \
    'LOCAL_SCRUB_STATUS=success' \
    'LOCAL_SCRUB_REASON=none' >"${state}"
  chown 0:0 "${state}"
  chmod 0600 "${state}"
}

write_backup_failed_state() {
  local reason="$1"
  local state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  printf '%s\n' \
    'VERSION=2' \
    "SNAPSHOT_ID=$(fixture_checkpoint_identity)" \
    "CHECKED_AT_EPOCH=$(date +%s)" \
    'EXTERNAL_STATUS=disabled_degraded' \
    'EXTERNAL_REASON=no_external_target' \
    'LOCAL_SCRUB_STATUS=failure' \
    "LOCAL_SCRUB_REASON=${reason}" >"${state}"
  chown 0:0 "${state}"
  chmod 0600 "${state}"
}

write_monitor_baseline() {
  local responses_429="$1"
  local responses_503="$2"
  local observed_at="${3:-$(date +%s)}"
  local baseline="${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline"
  printf '%s\n' \
    'VERSION=1' \
    "OBSERVED_AT_EPOCH=${observed_at}" \
    "INGEST_429_TOTAL=${responses_429}" \
    "INGEST_503_TOTAL=${responses_503}" >"${baseline}"
  chown 0:0 "${baseline}"
  chmod 0600 "${baseline}"
}

@test "monitor refuses an anonymous runtime, partial enforcement or a failed check before sending either credentialed request" {
  write_metrics 0 0 1 0 0 0 0
  write_backup_degraded_state
  write_restore_success
  for probe in "200 200 0" "401 200 0" "401 302 0" "403 401 0" "401 401 28"; do
    read -r ERROR_HUB_FAKE_ANON_READY ERROR_HUB_FAKE_ANON_METRICS ERROR_HUB_FAKE_ANON_EXIT <<<"${probe}"
    export ERROR_HUB_FAKE_ANON_READY ERROR_HUB_FAKE_ANON_METRICS ERROR_HUB_FAKE_ANON_EXIT
    : >"${ERROR_HUB_MONITOR_LOG}"
    run "${repository_root}/deploy/home-dev/monitor.sh"
    [ "${status}" -ne 0 ]
    grep -Fx 'SENTRYBOX_ALERTS=monitor_auth_pending' "${ERROR_HUB_MONITOR_LOG}"
    grep -Fx 'anonymous /health/ready' "${fixture_root}/requests"
    ! grep -F 'authenticated' "${fixture_root}/requests"
    [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline" ]
  done
}

@test "monitor checks both anonymous responses before any bearer" {
  write_metrics 0 0 1 0 0 0 0
  write_backup_degraded_state
  write_restore_success
  run "${repository_root}/deploy/home-dev/monitor.sh"
  [ "${status}" -eq 0 ]
  [ "$(cat "${fixture_root}/requests")" = $'anonymous /health/ready\nanonymous /metrics\nauthenticated /health/ready\nauthenticated /metrics' ]
}

@test "monitor emits only structured private metadata for simultaneous operational failures" {
  write_metrics 5100273664 7 0 1 1 2 2
  write_backup_degraded_state
  write_monitor_baseline 0 0
  write_restore_success 1704067200
  export ERROR_HUB_FAKE_READY_STATUS=503

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'MESSAGE=SentryBox operational alert' "${ERROR_HUB_MONITOR_LOG}"
  grep -Fx 'PRIORITY=3' "${ERROR_HUB_MONITOR_LOG}"
  grep -Fx 'SENTRYBOX_ALERTS=readiness_failed,physical_warning,ingest_disabled,retention_failed,dead_letter_webhook,repeated_429,repeated_503,restore_test_stale' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Eiq '(dsn|hmac|token|downloaded_export)=' "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor ignores lifetime retention failures after the latest run succeeds" {
  write_metrics 4831838208 41 1 0 0 100 200
  write_backup_degraded_state
  write_restore_success

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -eq 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=none' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'retention_failed' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_429' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_503' "${ERROR_HUB_MONITOR_LOG}"
  baseline="${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline"
  [ "$(stat -c '%a:%u:%g:%h' "${baseline}")" = '600:0:0:1' ]
  grep -Fx 'INGEST_429_TOTAL=100' "${baseline}"
  grep -Fx 'INGEST_503_TOTAL=200' "${baseline}"
}

@test "monitor alerts on bounded 429 and 503 deltas rather than lifetime totals" {
  write_metrics 4831838208 0 1 0 0 100 200
  write_backup_degraded_state
  write_restore_success

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -eq 0 ]
  ! grep -Fq 'repeated_429' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_503' "${ERROR_HUB_MONITOR_LOG}"

  : >"${ERROR_HUB_MONITOR_LOG}"
  write_metrics 4831838208 0 1 0 0 102 202
  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=repeated_429,repeated_503' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor treats counter resets as a new bounded observation window" {
  write_monitor_baseline 500 500
  write_backup_degraded_state
  write_restore_success
  write_metrics 4831838208 0 1 0 0 1 1

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -eq 0 ]
  ! grep -Fq 'repeated_429' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_503' "${ERROR_HUB_MONITOR_LOG}"

  : >"${ERROR_HUB_MONITOR_LOG}"
  write_metrics 4831838208 0 1 0 0 3 3
  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=repeated_429,repeated_503' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor re-establishes its baseline after an unbounded observation gap" {
  write_monitor_baseline 0 0 1
  write_backup_degraded_state
  write_restore_success
  write_metrics 4831838208 0 1 0 0 100 100

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -eq 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=none' \
    "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_429' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_503' "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor never treats a fresh rollback snapshot as external backup success" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_restore_success
  printf 'fresh rollback snapshot\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=backup_scrub_unavailable,restore_test_unverified' \
    "${ERROR_HUB_MONITOR_LOG}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/backup.success" ]
}

@test "monitor reports a failed local retained scrub separately from the missing external target" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_backup_failed_state retained_scrub_failed
  write_restore_success

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=backup_scrub_failed' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor reports a local retained scrub older than 26 hours separately from the missing external target" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_backup_degraded_state "$(( $(date +%s) - 27 * 60 * 60 ))"
  write_restore_success

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=backup_scrub_stale' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor reports a local retained scrub beyond five minutes of future clock skew" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_backup_degraded_state "$(( $(date +%s) + 10 * 60 ))"
  write_restore_success

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=backup_scrub_future' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor bounds the metrics response and never publishes a baseline from an oversized body" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_backup_degraded_state
  write_restore_success
  export ERROR_HUB_FAKE_METRICS_OVERSIZED=1

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fq 'metrics_oversized' "${ERROR_HUB_MONITOR_LOG}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline" ]
}

@test "monitor alerts when the restore marker is beyond bounded future clock skew" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_backup_degraded_state
  write_restore_success "$(( $(date +%s) + 10 * 60 ))"

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=restore_test_future' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor alerts when the dead-letter metric is missing or malformed" {
  write_backup_degraded_state
  write_restore_success
  for variant in missing malformed; do
    write_metrics 4831838208 0 1 0 0 0 0
    if [[ "${variant}" == missing ]]; then
      sed -i '/sentrybox_outbox_deliveries{state="dead_letter"}/d' \
        "${ERROR_HUB_FAKE_METRICS}"
    else
      sed -i \
        's/sentrybox_outbox_deliveries{state="dead_letter"} 0/sentrybox_outbox_deliveries{state="dead_letter"} NaN/' \
        "${ERROR_HUB_FAKE_METRICS}"
    fi
    : >"${ERROR_HUB_MONITOR_LOG}"

    run "${repository_root}/deploy/home-dev/monitor.sh"

    [ "${status}" -ne 0 ]
    grep -Fx \
      'SENTRYBOX_ALERTS=dead_letter_metric_unavailable' \
      "${ERROR_HUB_MONITOR_LOG}"
  done
}

@test "monitor rejects hard-linked counter and restore state" {
  write_metrics 4831838208 0 1 0 0 900 900
  write_backup_degraded_state
  printf 'unsafe\n' >"${fixture_root}/unsafe-state"
  chmod 0600 "${fixture_root}/unsafe-state"
  ln "${fixture_root}/unsafe-state" \
    "${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline"
  ln "${fixture_root}/unsafe-state" \
    "${fixture_root}/var/lib/sentrybox-deploy/restore-test.success"

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=monitor_state_invalid,restore_test_state_invalid' \
    "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_429' "${ERROR_HUB_MONITOR_LOG}"
  ! grep -Fq 'repeated_503' "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor rejects non-canonical trusted counter state before arithmetic" {
  write_metrics 4831838208 0 1 0 0 900 900
  write_backup_degraded_state
  write_restore_success
  baseline="${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline"
  printf '%s\n' \
    'VERSION=1' \
    'OBSERVED_AT_EPOCH=08' \
    'INGEST_429_TOTAL=0' \
    'INGEST_503_TOTAL=0' >"${baseline}"
  chmod 0600 "${baseline}"

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=monitor_state_invalid' \
    "${ERROR_HUB_MONITOR_LOG}"
}

@test "monitor rejects unsafe backup state without treating it as success" {
  write_metrics 4831838208 0 1 0 0 0 0
  write_restore_success
  printf '%s\n' \
    'VERSION=1' \
    "CHECKED_AT_EPOCH=$(date +%s)" \
    'EXTERNAL_STATUS=disabled_degraded' \
    'EXTERNAL_REASON=no_external_target' \
    'LOCAL_SCRUB_STATUS=success' \
    'LOCAL_SCRUB_REASON=none' >"${fixture_root}/unsafe-backup-state"
  chmod 0600 "${fixture_root}/unsafe-backup-state"
  ln "${fixture_root}/unsafe-backup-state" \
    "${fixture_root}/var/lib/sentrybox-deploy/backup.state"

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=backup_state_invalid' \
    "${ERROR_HUB_MONITOR_LOG}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/backup.success" ]
}

@test "monitor rejects a deployment state directory outside the root-private boundary" {
  write_metrics 4831838208 0 1 0 0 0 0
  chmod 0755 "${fixture_root}/var/lib/sentrybox-deploy"

  run "${repository_root}/deploy/home-dev/monitor.sh"

  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=state_directory_invalid' \
    "${ERROR_HUB_MONITOR_LOG}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/monitor-baseline" ]
}


@test "monitor associates scrub and restore evidence with the sealed checkpoint and reports data age separately" {
  local state="${fixture_root}/var/lib/sentrybox-deploy"
  local backup="${fixture_root}/var/lib/sentrybox/backups"
  local generation=release.aaaaaaaaaaaa
  write_metrics 0 0 1 0 0 0 0
  mkdir -m 0700 "${backup}/${generation}"
  printf 'ERROR_HUB_ROLLBACK_GENERATION=%s\n' "${generation}" >>"${state}/current.env"
  printf '%s\n' "$(( $(date +%s) - 864000 ))" >"${backup}/${generation}/captured-at"
  chmod 0600 "${backup}/${generation}/captured-at"
  write_restore_success
  write_backup_degraded_state
  mv "${backup}/predeploy.sqlite" "${backup}/${generation}/predeploy.sqlite"
  # The move changes ctime. Record the successful validation of the published inode.
  local identity
  identity="$(/usr/bin/python3 -I -c 'import os,sys; s=os.stat(sys.argv[1]); print(f"{s.st_dev}.{s.st_ino}.{s.st_ctime_ns}")' "${backup}/${generation}/predeploy.sqlite")"
  sed -i "s/^SNAPSHOT_ID=.*/SNAPSHOT_ID=${identity}/" "${state}/backup.state"
  printf 'success %s %s\n' "$(date +%s)" "${identity}" >"${state}/restore-test.success"
  cp -p "${state}/restore-test.success" "${state}/restore-test.attempt"
  run "${repository_root}/deploy/home-dev/monitor.sh"
  [ "${status}" -eq 0 ]
  grep -E '^SENTRYBOX_SNAPSHOT_DATA_AGE_SECONDS=8640[0-9][0-9]$' "${ERROR_HUB_MONITOR_LOG}"
  printf 'failure %s %s\n' "$(date +%s)" "${identity}" >"${state}/restore-test.attempt"
  run "${repository_root}/deploy/home-dev/monitor.sh"
  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=restore_test_failed' "${ERROR_HUB_MONITOR_LOG}"
  cp -p "${state}/restore-test.success" "${state}/restore-test.attempt"
  cp -p "${backup}/${generation}/predeploy.sqlite" "${backup}/${generation}/replacement"
  mv "${backup}/${generation}/replacement" "${backup}/${generation}/predeploy.sqlite"
  run "${repository_root}/deploy/home-dev/monitor.sh"
  [ "${status}" -ne 0 ]
  grep -Fx 'SENTRYBOX_ALERTS=backup_scrub_unverified,restore_test_unverified' "${ERROR_HUB_MONITOR_LOG}"
}
