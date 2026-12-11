#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" == production-project ]]; then
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin
fi

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly script_directory
# shellcheck source=deploy/home-dev/common.sh
source "${script_directory}/common.sh"

stop_current_runtime() {
  ERROR_HUB_IMAGE="${ERROR_HUB_STATE_IMAGE}" \
    ERROR_HUB_PRIVATE_ORIGIN="${ERROR_HUB_STATE_PRIVATE_ORIGIN}" \
    error_hub_docker_compose stop --timeout 30 sentrybox
}

# These traps are armed only after installing maintenance routing.
# shellcheck disable=SC2329
fail_protected_remount() {
  local status=$?
  trap - EXIT HUP INT TERM
  if ! error_hub_apply_caddy_fragment "${error_hub_caddy_maintenance_source}"; then
    printf 'Maintenance routing could not be verified; operator intervention required.\n' >&2
  fi
  if ! stop_current_runtime; then
    printf 'Candidate shutdown was not verified; operator intervention required.\n' >&2
  else
    if [[ -n "${error_hub_provision_transition:-}" ]]; then
      printf 'Candidate stopped. Creation remains paused; use verified operator recovery, not an ordinary retry.\n' >&2
    else
      printf 'Candidate stopped. Correct the manifest and retry the protected command.\n' >&2
    fi
  fi
  exit "${status}"
}

if [[ "${1:-}" == production-project ]]; then
  shift
  # shellcheck source=deploy/home-dev/production-project.sh
  source "${script_directory}/production-project.sh"
  error_hub_production_project "$@"
  exit $?
fi

(( $# == 1 )) || exit 2
error_hub_read_state "${error_hub_current_state}"
case "${1:-}" in
  start)
    ERROR_HUB_PRIVATE_ORIGIN="${ERROR_HUB_STATE_PRIVATE_ORIGIN}" \
      "${script_directory}/preflight.sh" "${ERROR_HUB_STATE_IMAGE}"
    error_hub_compose_up "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
    ;;
  reload|reload-project-config)
    error_hub_require_root_private_file "${error_hub_lock_file}" "SentryBox deployment lock"
    exec 9<"${error_hub_lock_file}"
    if ! flock -n 9; then
      printf 'SentryBox deployment or maintenance owns the runtime lock.\n' >&2
      exit 1
    fi
    # Rollback or deploy may have completed just before we acquired the lock.
    error_hub_read_state "${error_hub_current_state}"
    error_hub_select_project_config
    if [[ "$1" == "reload" && "${error_hub_project_profile}" == "home-dev-mixed" ]]; then
      printf 'Mixed profile reload requires the protected reload-project-config command.\n' >&2
      exit 1
    fi
    if [[ "$1" == "reload-project-config" ]] && { (( EUID != 0 )) || [[ "${error_hub_project_profile}" != "home-dev-mixed" ]]; }; then
      printf 'Protected project config reload requires root and the mixed profile.\n' >&2
      exit 1
    fi
    error_hub_pause_project_provision "${ERROR_HUB_STATE_IMAGE}"
    provision_manifest="$(sha256sum -- "${error_hub_project_config}")"
    if [[ "$1" == "reload" ]]; then
      if [[ "${error_hub_project_profile}" == "home-dev-mixed" ]]; then
        printf 'Mixed profile reload requires the protected reload-project-config command.\n' >&2
        exit 1
      fi
      # Refuse a legacy-looking reload if the fixed mixed manifest disappeared
      # while the database still contains the mixed bindings.
      error_hub_prepare_compose_up "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}" remount
      if [[ "${error_hub_project_profile}" != "home-dev" ]]; then
        printf 'Project profile changed during reload. Use the protected command.\n' >&2
        exit 1
      fi
      error_hub_compose_up_prepared "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
      error_hub_verify_and_reopen_project_provision "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}" "${provision_manifest%% *}"
    else
      if (( EUID != 0 )) || [[ "${error_hub_project_profile}" != "home-dev-mixed" ]]; then
        printf 'Protected project config reload requires root and the mixed profile.\n' >&2
        exit 1
      fi
      expected_manifest="$(sha256sum -- "${error_hub_project_config}")"
      error_hub_prepare_compose_up "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}" remount
      if [[ "${error_hub_project_profile}" != "home-dev-mixed" ]] ||
        [[ "$(sha256sum -- "${error_hub_project_config}")" != "${expected_manifest}" ]]; then
        printf 'Project manifest changed during validation. Retry with a stable manifest.\n' >&2
        exit 1
      fi
      error_hub_apply_caddy_fragment "${error_hub_caddy_maintenance_source}"
      trap fail_protected_remount EXIT
      trap 'exit 129' HUP
      trap 'exit 130' INT
      trap 'exit 143' TERM
      error_hub_compose_up_prepared "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}" remount
      mounted_manifest="$(
        ERROR_HUB_IMAGE="${ERROR_HUB_STATE_IMAGE}" \
          ERROR_HUB_PRIVATE_ORIGIN="${ERROR_HUB_STATE_PRIVATE_ORIGIN}" \
          ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_project_config}" \
          error_hub_docker_compose exec -T sentrybox sha256sum -- /run/config/sentrybox-projects.json
      )"
      if [[ "${mounted_manifest%% *}" != "${expected_manifest%% *}" ]]; then
        printf 'Mounted project manifest differs from the verified host file.\n' >&2
        exit 1
      fi
      curl --silent --show-error --fail --max-time 10 \
        --header "Host: ${ERROR_HUB_STATE_PRIVATE_ORIGIN#https://}" \
        http://127.0.0.1:8141/health/ready >/dev/null
      error_hub_apply_caddy_fragment "${error_hub_caddy_normal_source}"
      error_hub_verify_and_reopen_project_provision "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_PRIVATE_ORIGIN}" "${provision_manifest%% *}"
      trap - EXIT HUP INT TERM
    fi
    ;;
  stop)
    stop_current_runtime
    ;;
  *)
    printf 'Usage: runtime.sh {start|reload|reload-project-config|stop}\n' >&2
    exit 2
    ;;
esac
