#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly script_directory
# shellcheck source=deploy/home-dev/common.sh
source "${script_directory}/common.sh"
readonly database_operations="${script_directory}/database-operations.mjs"

for executable in chmod curl docker find flock jq stat; do
  error_hub_require_command "${executable}"
done

automatic_rollback=0
if (( $# == 2 )) && [[ "$1" == "--automatic" ]]; then
  automatic_rollback=1
elif (( $# != 0 )); then
  printf 'Usage: rollback.sh [--automatic STAGED_GENERATION].\n' >&2
  exit 2
fi
readonly automatic_rollback

if (( automatic_rollback == 0 )); then
  error_hub_require_root_private_directory \
    "${error_hub_state_directory}" "SentryBox deployment state directory"
  umask 077
  exec 9>"${error_hub_lock_file}"
  if ! flock -n 9; then
    printf 'SentryBox deployment or maintenance owns the runtime lock.\n' >&2
    exit 1
  fi
fi

error_hub_read_state "${error_hub_current_state}"
readonly current_image="${ERROR_HUB_STATE_IMAGE}"
readonly current_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
readonly current_sha="${ERROR_HUB_STATE_SHA}"
readonly current_generation="${ERROR_HUB_STATE_GENERATION}"
error_hub_select_generation "${2:-${current_generation}}"
readonly backup_file="${ERROR_HUB_CHECKPOINT_FILE}"
error_hub_read_state "${ERROR_HUB_CHECKPOINT_PREVIOUS}"
readonly previous_image="${ERROR_HUB_STATE_IMAGE}"
readonly previous_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
readonly previous_sha="${ERROR_HUB_STATE_SHA}"

if ! error_hub_validate_project_config "${previous_image}"; then
  printf 'Previous image cannot validate the selected project profile. Live data was preserved.\n' >&2
  exit 1
fi
readonly rollback_profile="${error_hub_project_profile}"

runtime_changed=0
rollback_committed=0
restore_staging=""
state_write_started=0

cleanup() {
  local exit_status=$?
  local runtime_restore_status=0
  local state_restore_status=0
  trap - EXIT INT TERM
  set +e
  if [[ -n "${restore_staging}" ]]; then
    rm -rf -- "${restore_staging}" || exit_status=1
  fi
  if (( runtime_changed == 1 && rollback_committed == 0 )); then
    error_hub_compose_up "${current_image}" "${current_origin}" \
      || runtime_restore_status=$?
    if (( runtime_restore_status == 0 )); then
      error_hub_health_checks "${current_origin}" "${current_image}" \
      || runtime_restore_status=$?
    fi
    if (( runtime_restore_status != 0 )); then
      printf 'Rollback runtime restoration failed.\n' >&2
    fi
  fi
  if (( state_write_started == 1 && rollback_committed == 0 )); then
    if ! error_hub_read_state "${error_hub_current_state}" \
      || [[ "${ERROR_HUB_STATE_IMAGE:-}" != "${current_image}" \
        || "${ERROR_HUB_STATE_PRIVATE_ORIGIN:-}" != "${current_origin}" \
        || "${ERROR_HUB_STATE_SHA:-}" != "${current_sha}" ]]; then
      error_hub_write_state \
        "${error_hub_current_state}" \
        "${current_image}" \
        "${current_origin}" \
        "${current_sha}" "${current_generation}" || state_restore_status=$?
    fi
    if (( state_restore_status != 0 )); then
      printf 'Rollback state restoration failed.\n' >&2
    fi
  fi
  if (( exit_status == 0 )); then
    if (( runtime_restore_status != 0 )); then
      exit_status="${runtime_restore_status}"
    elif (( state_restore_status != 0 )); then
      exit_status="${state_restore_status}"
    fi
  fi
  exit "${exit_status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

runtime_uid="${ERROR_HUB_RUNTIME_UID:-1000}"
runtime_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
readonly runtime_uid runtime_gid
if [[ ! "${runtime_uid}" =~ ^[1-9][0-9]*$ \
  || ! "${runtime_gid}" =~ ^[1-9][0-9]*$ ]]; then
  printf 'Rollback requires a numeric non-root runtime UID and GID.\n' >&2
  exit 1
fi

verdict=valid
if [[ -e "${error_hub_database}" || -L "${error_hub_database}" ]]; then
  if [[ ! -f "${error_hub_database}" || -L "${error_hub_database}" ]]; then
    printf 'Rollback requires a regular live database.\n' >&2
    exit 1
  fi
  if ! verdict="$(docker run --rm --interactive \
    --label sentrybox-check=rollback-integrity \
    --user "${runtime_uid}:${runtime_gid}" \
    --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
    --entrypoint node "${previous_image}" \
    --input-type=module - rollback-integrity <"${database_operations}")"; then
    printf 'Rollback database probe was inconclusive. Live data was preserved.\n' >&2
    exit 1
  fi
elif [[ -e "${backup_file}" ]]; then
  printf 'Live database is missing. Operator recovery is required.\n' >&2
  exit 1
fi

case "${verdict}" in
  valid)
    if [[ "${rollback_profile}" == "home-dev" && -f "${error_hub_database}" ]] &&
      ! error_hub_validate_database_profile "${previous_image}" home-dev rollback-project-profile; then
      printf 'Live project bindings are not compatible with the legacy profile. Live data was preserved.\n' >&2
      exit 1
    fi
    ;;
  recovery-required)
    if [[ "${rollback_profile}" == "home-dev-mixed" ]]; then
      printf 'Mixed profile requires operator database recovery. Live data was preserved.\n' >&2
      exit 1
    fi
    error_hub_require_root_private_file "${backup_file}" "Pre-deployment backup"
    [[ -s "${backup_file}" ]]
    restore_staging="$(mktemp -d "${error_hub_state_directory}/rollback.XXXXXX")"
    install -o "${runtime_uid}" -g "${runtime_gid}" -m 0600 \
      "${backup_file}" "${restore_staging}/snapshot.sqlite"
    chown "${runtime_uid}:${runtime_gid}" "${restore_staging}"
    docker run --rm --interactive \
      --label sentrybox-check=validate-checkpoint --user "${runtime_uid}:${runtime_gid}" \
      --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
      --mount "type=bind,src=${restore_staging},dst=/snapshot" \
      --entrypoint node "${previous_image}" \
      --input-type=module - validate-checkpoint <"${database_operations}"

    runtime_changed=1
    ERROR_HUB_IMAGE="${previous_image}" ERROR_HUB_PRIVATE_ORIGIN="${previous_origin}" \
      error_hub_docker_compose stop --timeout 30 sentrybox >/dev/null
    docker run --rm --interactive \
      --label sentrybox-check=rollback-restore --user "${runtime_uid}:${runtime_gid}" \
      --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
      --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
      --mount "type=bind,src=${restore_staging},dst=/snapshot,readonly" \
      --entrypoint node "${previous_image}" \
      --input-type=module - rollback-restore <"${database_operations}"
    ;;
  *)
    printf 'Rollback database verdict was missing or invalid. Live data was preserved.\n' >&2
    exit 1
    ;;
esac

runtime_changed=1
error_hub_compose_up "${previous_image}" "${previous_origin}"
error_hub_health_checks "${previous_origin}" "${previous_image}"
if [[ "${previous_image}" != "${current_image}" \
  || "${previous_origin}" != "${current_origin}" \
  || "${previous_sha}" != "${current_sha}" ]]; then
  state_write_started=1
  error_hub_write_state \
    "${error_hub_current_state}" \
    "${previous_image}" \
    "${previous_origin}" \
    "${previous_sha}" "${current_generation}"
fi
rollback_committed=1

printf 'SentryBox rolled back to %s.\n' "${previous_sha}"
