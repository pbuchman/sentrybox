#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly script_directory
# shellcheck source=deploy/home-dev/common.sh
source "${script_directory}/common.sh"

for executable in awk chown chmod curl date logger mktemp mv rm stat; do
  error_hub_require_command "${executable}"
done

readonly physical_warning_bytes=$((9 * 1024 * 1024 * 1024 / 2))
readonly ingest_disabled_bytes=$((19 * 1024 * 1024 * 1024 / 4))
readonly monitor_max_interval_seconds=$((10 * 60))
readonly backup_scrub_max_age_seconds=$((26 * 60 * 60))
readonly backup_scrub_future_skew_seconds=$((5 * 60))
readonly restore_test_max_age_seconds=$((35 * 24 * 60 * 60))
readonly restore_test_future_skew_seconds=$((5 * 60))
readonly metrics_max_bytes=$((256 * 1024))

snapshot_data_age=unknown
snapshot_identity=unknown
verification_pending=none
restore_attempt_status=unknown
restore_attempt_epoch=unknown
restore_attempt_id=unknown
restore_success_epoch=unknown
restore_success_id=unknown

emit_monitor_result() {
  local priority="$1"
  local message="$2"
  local alert_list="$3"
  printf '%s\n' \
    "MESSAGE=${message}" \
    "PRIORITY=${priority}" \
    'SENTRYBOX_COMPONENT=operations' \
    'SENTRYBOX_CHECK=home_dev' \
    "SENTRYBOX_SNAPSHOT_ID=${snapshot_identity}" \
    "SENTRYBOX_VERIFICATION_PENDING=${verification_pending}" \
    "SENTRYBOX_SNAPSHOT_DATA_AGE_SECONDS=${snapshot_data_age}" \
    "SENTRYBOX_SCRUB_EPOCH=${BACKUP_CHECKED_AT_EPOCH:-unknown}" \
    "SENTRYBOX_RESTORE_ATTEMPT_RESULT=${restore_attempt_status}" \
    "SENTRYBOX_RESTORE_ATTEMPT_SNAPSHOT_ID=${restore_attempt_id}" \
    "SENTRYBOX_LAST_SUCCESS_SNAPSHOT_ID=${restore_success_id}" \
    "SENTRYBOX_RESTORE_ATTEMPT_EPOCH=${restore_attempt_epoch}" \
    "SENTRYBOX_LAST_RESTORE_SUCCESS_EPOCH=${restore_success_epoch}" \
    "SENTRYBOX_ALERTS=${alert_list}" | logger --journald
}

if ! error_hub_require_root_private_directory \
  "${error_hub_state_directory}" "SentryBox deployment state directory"; then
  emit_monitor_result 3 'SentryBox operational alert' 'state_directory_invalid'
  exit 1
fi
if ! error_hub_read_state "${error_hub_current_state}"; then
  emit_monitor_result 3 'SentryBox operational alert' 'deployment_state_invalid'
  exit 1
fi
readonly private_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"

umask 077
metrics_file="$(mktemp "${error_hub_state_directory}/monitor-metrics.XXXXXX")"
readonly metrics_file
trap 'rm -f -- "${metrics_file}"' EXIT

metric_value() {
  local metric_name="$1"
  awk -v metric_name="${metric_name}" '
    $1 == metric_name && $2 ~ /^[0-9]+$/ { print $2; found = 1; exit }
    END { if (!found) exit 1 }
  ' "${metrics_file}"
}

bounded_metric_integer() {
  local value="$1"
  [[ "${value}" =~ ^(0|[1-9][0-9]{0,15})$ ]]
}

read_restore_record() {
  local path="$1" line
  error_hub_require_root_private_file "${path}" "Restore evidence" || return 1
  line="$(<"${path}")"
  [[ "${line}" =~ ^(failure|running|success)\ (0|[1-9][0-9]{0,15})\ (unknown|[0-9]+\.[0-9]+\.[0-9]+)$ ]] || return 1
  RESTORE_STATUS="${BASH_REMATCH[1]}"
  RESTORE_EPOCH="${BASH_REMATCH[2]}"
  RESTORE_ID="${BASH_REMATCH[3]}"
}

read_monitor_baseline() {
  local line key value
  local version="" observed_at="" responses_429="" responses_503=""
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ "${line}" == *=* ]] || return 1
    key="${line%%=*}"
    value="${line#*=}"
    case "${key}" in
      VERSION)
        [[ -z "${version}" ]] || return 1
        version="${value}"
        ;;
      OBSERVED_AT_EPOCH)
        [[ -z "${observed_at}" ]] || return 1
        observed_at="${value}"
        ;;
      INGEST_429_TOTAL)
        [[ -z "${responses_429}" ]] || return 1
        responses_429="${value}"
        ;;
      INGEST_503_TOTAL)
        [[ -z "${responses_503}" ]] || return 1
        responses_503="${value}"
        ;;
      *) return 1 ;;
    esac
  done <"${error_hub_monitor_baseline_file}"
  [[ "${version}" == "1" ]] || return 1
  bounded_metric_integer "${observed_at}" || return 1
  bounded_metric_integer "${responses_429}" || return 1
  bounded_metric_integer "${responses_503}" || return 1
  MONITOR_PREVIOUS_OBSERVED_AT="${observed_at}"
  MONITOR_PREVIOUS_429="${responses_429}"
  MONITOR_PREVIOUS_503="${responses_503}"
}

write_monitor_baseline() {
  local observed_at="$1"
  local responses_429="$2"
  local responses_503="$3"
  local baseline_temporary
  baseline_temporary="$(
    mktemp "${error_hub_monitor_baseline_file}.tmp.XXXXXX"
  )"
  if ! printf '%s\n' \
    'VERSION=1' \
    "OBSERVED_AT_EPOCH=${observed_at}" \
    "INGEST_429_TOTAL=${responses_429}" \
    "INGEST_503_TOTAL=${responses_503}" >"${baseline_temporary}"; then
    rm -f -- "${baseline_temporary}"
    return 1
  fi
  error_hub_publish_root_private_file \
    "${baseline_temporary}" "${error_hub_monitor_baseline_file}" \
    "SentryBox monitor baseline"
}

read_backup_state() {
  local line key value
  local version="" checked_at="" external_status="" external_reason=""
  local local_scrub_status="" local_scrub_reason="" snapshot_id=""
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ "${line}" == *=* ]] || return 1
    key="${line%%=*}"
    value="${line#*=}"
    case "${key}" in
      VERSION)
        [[ -z "${version}" ]] || return 1
        version="${value}"
        ;;
      SNAPSHOT_ID)
        [[ -z "${snapshot_id}" && "${value}" =~ ^(unknown|[0-9]+\.[0-9]+\.[0-9]+)$ ]] || return 1
        snapshot_id="${value}"
        ;;
      CHECKED_AT_EPOCH)
        [[ -z "${checked_at}" ]] || return 1
        checked_at="${value}"
        ;;
      EXTERNAL_STATUS)
        [[ -z "${external_status}" ]] || return 1
        external_status="${value}"
        ;;
      EXTERNAL_REASON)
        [[ -z "${external_reason}" ]] || return 1
        external_reason="${value}"
        ;;
      LOCAL_SCRUB_STATUS)
        [[ -z "${local_scrub_status}" ]] || return 1
        local_scrub_status="${value}"
        ;;
      LOCAL_SCRUB_REASON)
        [[ -z "${local_scrub_reason}" ]] || return 1
        local_scrub_reason="${value}"
        ;;
      *) return 1 ;;
    esac
  done <"${error_hub_backup_state_file}"
  [[ ( "${version}" == "1" || ( "${version}" == "2" && -n "${snapshot_id}" ) ) \
    && "${external_status}" == "disabled_degraded" \
    && "${external_reason}" == "no_external_target" ]] \
    || return 1
  bounded_metric_integer "${checked_at}" || return 1
  case "${local_scrub_status}:${local_scrub_reason}" in
    success:none | \
      failure:lock_unavailable | \
      failure:deployment_state_invalid | \
      failure:retained_snapshot_invalid | \
      failure:retained_scrub_failed | \
      failure:scrub_incomplete) ;;
    *) return 1 ;;
  esac
  BACKUP_SNAPSHOT_ID="${snapshot_id:-unknown}"
  BACKUP_CHECKED_AT_EPOCH="${checked_at}"
  BACKUP_LOCAL_SCRUB_STATUS="${local_scrub_status}"
  BACKUP_LOCAL_SCRUB_REASON="${local_scrub_reason}"
}

# A replacement alone never earns a grace period. Require a live start
# job and a recently sealed file. The data capture time can be days older.
checkpoint_job_pending() {
  local stage="$1" sealed_ns="${snapshot_identity##*.}" sealed_at jobs
  [[ "${sealed_ns}" =~ ^[1-9][0-9]{18}$ ]] || return 1
  sealed_at="${sealed_ns:0:10}"
  jobs="$(LC_ALL=C systemctl list-jobs --no-legend --no-pager --plain \
    sentrybox-backup.service sentrybox-restore-test.service)" || return 1
  if [[ "${stage}" == running ]]; then
    # The daily job writes its incomplete sentinel before replacing an old file.
    [[ "${jobs}" =~ sentrybox-backup\.service[[:space:]]+start[[:space:]]+running ]] || return 1
    (( now >= BACKUP_CHECKED_AT_EPOCH && now - BACKUP_CHECKED_AT_EPOCH <= 30 * 60 )) || return 1
    verification_pending=scrub
    return 0
  fi
  # The previous restore can occupy 45 minutes before a 30-minute scrub.
  (( now >= sealed_at && now - sealed_at <= 75 * 60 )) || return 1
  if [[ "${jobs}" =~ sentrybox-backup\.service[[:space:]]+start[[:space:]]+(waiting|running) ]]; then
    verification_pending=scrub
  elif [[ "${stage}" == restore && "${BACKUP_SNAPSHOT_ID:-}" == "${snapshot_identity}" \
    && "${jobs}" =~ sentrybox-restore-test\.service[[:space:]]+start[[:space:]]+(waiting|running) ]] \
    && (( now - sealed_at <= 45 * 60 )); then
    verification_pending=restore
  else
    return 1
  fi
}

# Control can be installed before the authenticated image. Check both routes
# before sending the monitor credential to either one. Stay within the unit's
# 30-second limit, including the two authenticated checks below.
for endpoint in health/ready metrics; do
  if ! anonymous_status="$(curl --disable --noproxy '*' --silent --max-time 3 \
    --max-filesize "${metrics_max_bytes}" --output /dev/null --write-out '%{http_code}' \
    "${private_origin}/${endpoint}")" || [[ "${anonymous_status}" != 401 ]]; then
    emit_monitor_result 3 'SentryBox operational alert' 'monitor_auth_pending'
    exit 1
  fi
done

if ! error_hub_require_probe_header monitor; then
  emit_monitor_result 3 'SentryBox operational alert' 'monitor_credential_invalid'
  exit 1
fi
readonly monitor_header="@${error_hub_probe_directory}/monitor.header"
alerts=()
if ! ready_status="$(curl --disable --noproxy '*' --header "${monitor_header}" --silent --show-error --output /dev/null --write-out '%{http_code}' \
  --max-time 10 "${private_origin}/health/ready")" || [[ "${ready_status}" != "200" ]]; then
  alerts+=(readiness_failed)
fi

metrics_available=1
metrics_curl_status=0
if (
  ulimit -f "$((metrics_max_bytes / 1024))"
  curl --disable --noproxy '*' --header "${monitor_header}" --silent --show-error --fail --max-time 10 \
    --max-filesize "${metrics_max_bytes}" "${private_origin}/metrics"
) >"${metrics_file}"; then
  metrics_file_bytes="$(stat -c '%s' "${metrics_file}")"
  if [[ ! "${metrics_file_bytes}" =~ ^[0-9]+$ ]] \
    || (( metrics_file_bytes > metrics_max_bytes )); then
    metrics_available=0
    alerts+=(metrics_oversized)
    : >"${metrics_file}"
  fi
else
  metrics_curl_status=$?
  metrics_file_bytes="$(stat -c '%s' "${metrics_file}" 2>/dev/null || true)"
  metrics_available=0
  if [[ "${metrics_curl_status}" == 63 \
    || ( "${metrics_file_bytes}" =~ ^[0-9]+$ \
      && "${metrics_file_bytes}" -ge "${metrics_max_bytes}" ) ]]; then
    alerts+=(metrics_oversized)
  else
    alerts+=(metrics_unavailable)
  fi
  : >"${metrics_file}"
fi

physical_bytes="$(metric_value 'sentrybox_storage_physical_bytes' || true)"
if ! bounded_metric_integer "${physical_bytes}"; then
  alerts+=(physical_usage_unavailable)
elif (( physical_bytes > physical_warning_bytes )); then
  alerts+=(physical_warning)
fi
if bounded_metric_integer "${physical_bytes}" \
  && (( physical_bytes >= ingest_disabled_bytes )); then
  alerts+=(ingest_disabled)
fi

retention_success="$(metric_value 'sentrybox_retention_last_run{outcome="success"}' || true)"
retention_failure="$(metric_value 'sentrybox_retention_last_run{outcome="failure"}' || true)"
if [[ "${retention_success}" == "0" && "${retention_failure}" == "1" ]]; then
  alerts+=(retention_failed)
elif [[ ! "${retention_success}:${retention_failure}" =~ ^(0:0|1:0)$ ]]; then
  alerts+=(retention_status_unavailable)
fi

dead_letters="$(metric_value 'sentrybox_outbox_deliveries{state="dead_letter"}' || true)"
if ! bounded_metric_integer "${dead_letters}"; then
  alerts+=(dead_letter_metric_unavailable)
elif (( dead_letters > 0 )); then
  alerts+=(dead_letter_webhook)
fi

# These are application response counters. Reverse-proxy edge responses are not
# represented by the SentryBox process and therefore are outside this check.
responses_429="$(metric_value 'sentrybox_ingest_http_responses_total{status="429"}' || true)"
responses_503="$(metric_value 'sentrybox_ingest_http_responses_total{status="503"}' || true)"
if bounded_metric_integer "${responses_429}" \
  && bounded_metric_integer "${responses_503}"; then
  observed_at="$(date +%s)"
  baseline_valid=0
  monitor_state_alerted=0
  if [[ -e "${error_hub_monitor_baseline_file}" \
    || -L "${error_hub_monitor_baseline_file}" ]]; then
    if error_hub_require_root_private_file \
      "${error_hub_monitor_baseline_file}" "SentryBox monitor baseline" \
      && read_monitor_baseline; then
      baseline_valid=1
    else
      alerts+=(monitor_state_invalid)
      monitor_state_alerted=1
    fi
  fi

  if (( baseline_valid == 1 )); then
    for status in 429 503; do
      if [[ "${status}" == "429" ]]; then
        current="${responses_429}"
        previous="${MONITOR_PREVIOUS_429}"
      else
        current="${responses_503}"
        previous="${MONITOR_PREVIOUS_503}"
      fi
      if (( observed_at < MONITOR_PREVIOUS_OBSERVED_AT \
        || observed_at - MONITOR_PREVIOUS_OBSERVED_AT \
          > monitor_max_interval_seconds )); then
        delta=0
      elif (( current >= previous )); then
        delta=$((current - previous))
      else
        delta="${current}"
      fi
      if (( delta >= 2 )); then
        alerts+=("repeated_${status}")
      fi
    done
  fi
  if ! write_monitor_baseline \
    "${observed_at}" "${responses_429}" "${responses_503}"; then
    if (( monitor_state_alerted == 0 )); then
      alerts+=(monitor_state_invalid)
    fi
  fi
elif (( metrics_available == 1 )); then
  alerts+=(ingest_response_metrics_unavailable)
fi

check_recovery() {
  local BACKUP_SNAPSHOT_ID BACKUP_LOCAL_SCRUB_STATUS BACKUP_LOCAL_SCRUB_REASON
  BACKUP_CHECKED_AT_EPOCH=""
  snapshot_identity=unknown
  snapshot_data_age=unknown
  verification_pending=none
  restore_attempt_status=unknown
  restore_attempt_epoch=unknown
  restore_attempt_id=unknown
  restore_success_epoch=unknown
  restore_success_id=unknown
  # The HTTP probes can span a commit and reclamation of the old generation.
  if ! error_hub_read_state "${error_hub_current_state}"; then
    emit_monitor_result 3 'SentryBox operational alert' 'deployment_state_invalid'
    exit 1
  fi
  now="$(date +%s)"
  if error_hub_select_generation "${ERROR_HUB_STATE_GENERATION}" \
    && id_value="$(error_hub_checkpoint_identity "${ERROR_HUB_CHECKPOINT_FILE}" 2>/dev/null)"; then
    snapshot_identity="${id_value}"
    capture_file="${ERROR_HUB_CHECKPOINT_DIRECTORY}/captured-at"
    if [[ -n "${ERROR_HUB_STATE_GENERATION}" ]] && error_hub_require_root_private_file "${capture_file}" "Checkpoint data time"; then
      captured="$(<"${capture_file}")"
      if bounded_metric_integer "${captured}" && (( captured <= now )); then
        snapshot_data_age="$((now - captured))"
      fi
    fi
  fi

  if [[ -e "${error_hub_backup_state_file}" \
    || -L "${error_hub_backup_state_file}" ]]; then
    if ! error_hub_require_root_private_file \
      "${error_hub_backup_state_file}" "SentryBox backup state" \
      || ! read_backup_state; then
      alerts+=(backup_state_invalid)
    elif [[ "${BACKUP_LOCAL_SCRUB_STATUS}" == "failure" ]]; then
      if [[ "${BACKUP_LOCAL_SCRUB_REASON}" != scrub_incomplete ]] || ! checkpoint_job_pending running; then
        alerts+=(backup_scrub_failed)
      fi
    elif [[ "${snapshot_identity}" == unknown || "${BACKUP_SNAPSHOT_ID}" != "${snapshot_identity}" ]]; then
      checkpoint_job_pending scrub || alerts+=(backup_scrub_unverified)
    fi
    if bounded_metric_integer "${BACKUP_CHECKED_AT_EPOCH:-}"; then
      backup_observed_at="$(date +%s)"
      if (( BACKUP_CHECKED_AT_EPOCH - backup_observed_at \
        > backup_scrub_future_skew_seconds )); then
        alerts+=(backup_scrub_future)
      elif (( backup_observed_at - BACKUP_CHECKED_AT_EPOCH \
        > backup_scrub_max_age_seconds )); then
        alerts+=(backup_scrub_stale)
      fi
    fi
  else
    alerts+=(backup_scrub_unavailable)
  fi

  if [[ -e "${error_hub_restore_attempt_file}" || -L "${error_hub_restore_attempt_file}" ]]; then
    if read_restore_record "${error_hub_restore_attempt_file}"; then
      restore_attempt_status="${RESTORE_STATUS}"
      restore_attempt_epoch="${RESTORE_EPOCH}"
      restore_attempt_id="${RESTORE_ID}"
      if [[ "${RESTORE_STATUS}" == failure ]]; then
        alerts+=(restore_test_failed)
      elif [[ "${RESTORE_STATUS}" == running ]] && (( now - RESTORE_EPOCH > 45 * 60 )); then
        alerts+=(restore_test_incomplete)
      fi
    else
      alerts+=(restore_attempt_invalid)
    fi
  fi

  if [[ -e "${error_hub_restore_success_file}" || -L "${error_hub_restore_success_file}" ]]; then
    if ! read_restore_record "${error_hub_restore_success_file}" || [[ "${RESTORE_STATUS}" != success ]]; then
      alerts+=(restore_test_state_invalid)
    else
      restore_success_epoch="${RESTORE_EPOCH}"
      restore_success_id="${RESTORE_ID}"
      if [[ ! -e "${error_hub_restore_attempt_file}" ]]; then alerts+=(restore_attempt_missing); fi
      if [[ "${snapshot_identity}" == unknown || "${RESTORE_ID}" != "${snapshot_identity}" ]]; then
        if [[ "${verification_pending}" == none ]] && ! checkpoint_job_pending restore; then
          alerts+=(restore_test_unverified)
        fi
      fi
      if (( RESTORE_EPOCH - now > restore_test_future_skew_seconds )); then
        alerts+=(restore_test_future)
      elif (( now - RESTORE_EPOCH > restore_test_max_age_seconds )); then
        alerts+=(restore_test_stale)
      fi
    fi
  else
    alerts+=(restore_test_stale)
  fi
}

# A scrub can swap the file and publish its result between two reads.
# Resample once before alarming, without repeating HTTP checks or baselines.
application_alerts=("${alerts[@]}")
check_recovery
if [[ " ${alerts[*]} " =~ [[:space:]](backup_scrub_unverified|backup_scrub_failed|restore_test_unverified)[[:space:]] ]]; then
  alerts=("${application_alerts[@]}")
  check_recovery
fi

if (( ${#alerts[@]} == 0 )); then
  if [[ "${verification_pending}" == none ]]; then
    emit_monitor_result 6 'SentryBox operational check passed' 'none'
  else
    emit_monitor_result 6 'SentryBox checkpoint verification pending' 'none'
  fi
  exit 0
fi

IFS=, read -r -d '' alert_list < <(printf '%s,' "${alerts[@]}") || true
alert_list="${alert_list%,}"
emit_monitor_result 3 'SentryBox operational alert' "${alert_list}"
exit 1
