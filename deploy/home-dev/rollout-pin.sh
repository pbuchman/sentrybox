#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034,SC2154
# Loaded by protected install/deploy entry points after common.sh.
readonly error_hub_v9_hold="${error_hub_state_directory}/provision-v9-rollout.hold"
readonly error_hub_v9_pin="${error_hub_state_directory}/provision-v9-rollout.pin"

error_hub_v9_pin_read() {
  error_hub_v9_pinned_sha=""
  error_hub_v9_pinned_digest=""
  error_hub_v9_pinned_nonce=""
  if [[ ! -e "${error_hub_v9_pin}" && ! -L "${error_hub_v9_pin}" ]]; then return 0; fi
  error_hub_require_root_private_file "${error_hub_v9_pin}" "Approved rollout pin" || return 1
  local eh_line
  [[ "$(stat -c '%s' "${error_hub_v9_pin}")" == 153 ]] || return 1
  IFS= read -r eh_line <"${error_hub_v9_pin}" || return 1
  [[ "${eh_line}" =~ ^v1\ ([a-f0-9]{40})\ (sha256:[a-f0-9]{64})\ ([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$ ]] || return 1
  error_hub_v9_pinned_sha="${BASH_REMATCH[1]}"
  error_hub_v9_pinned_digest="${BASH_REMATCH[2]}"
  error_hub_v9_pinned_nonce="${BASH_REMATCH[3]}"
}

error_hub_v9_pin_expect() {
  local eh_sha="$1" eh_digest="${2:-}"
  if [[ -z "${error_hub_v9_pinned_sha}" ]]; then return 0; fi
  if [[ "${eh_sha}" != "${error_hub_v9_pinned_sha}" ]] ||
    [[ -n "${eh_digest}" && "${eh_digest}" != "${error_hub_v9_pinned_digest}" ]]; then
    printf 'Release is not the pinned canonical rollout.\n' >&2
    return 1
  fi
}
