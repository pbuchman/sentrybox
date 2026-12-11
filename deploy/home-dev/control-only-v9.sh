#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2154
# Only sourced by the early root-owned installer branch.
# shellcheck source=deploy/home-dev/rollout-pin.sh
source "${script_directory}/rollout-pin.sh"

error_hub_require_v9_intake_held() {
  local eh_nonce="$1" eh_unit eh_dropin eh_status eh_active_requests
  error_hub_require_root_private_file "${error_hub_v9_hold}" "Rollout intake hold"
  [[ "$(stat -c '%s' "${error_hub_v9_hold}")" == 37 && "$(<"${error_hub_v9_hold}")" == "${eh_nonce}" ]]
  for eh_unit in sentrybox-deploy-webhook.service sentrybox-deploy-request.socket; do
    eh_dropin="${error_hub_prefix}/etc/systemd/system/${eh_unit}.d/90-provision-v9-rollout-hold.conf"
    [[ -f "${eh_dropin}" && ! -L "${eh_dropin}" && ! -L "${eh_dropin%/*}" ]]
    [[ "$(stat -c '%a:%u:%g:%h' "${eh_dropin}")" == '644:0:0:1' ]]
    [[ "$(stat -c '%a:%u:%g' "${eh_dropin%/*}")" == '755:0:0' ]]
    cmp -s "${eh_dropin}" <(printf '%s\n' '[Unit]' 'ConditionPathExists=!/var/lib/sentrybox-deploy/provision-v9-rollout.hold')
    [[ "$(systemctl show "${eh_unit}" --property=DropInPaths --value)" == "${eh_dropin}" ]]
  done
  for eh_unit in sentrybox-deploy-webhook.service sentrybox-deploy-request.socket sentrybox-deploy.service sentrybox-deploy-bootstrap.service; do
    eh_status="$(systemctl show "${eh_unit}" --property=ActiveState --value)"
    [[ "${eh_status}" == inactive ]]
  done
  [[ "$(systemctl show sentrybox.service --property=ActiveState --value)" == active ]]
  eh_active_requests="$(systemctl list-units 'sentrybox-deploy-request@*.service' --state=active,activating,deactivating --no-legend --plain --no-pager)"
  [[ -z "${eh_active_requests}" ]]
  [[ ! -e "${error_hub_prefix}/run/sentrybox-deploy-request.sock" && ! -L "${error_hub_prefix}/run/sentrybox-deploy-request.sock" ]]
  [[ ! -e "${error_hub_request_file}" && ! -L "${error_hub_request_file}" ]]
  [[ ! -e "${error_hub_routing_pending}" && ! -L "${error_hub_routing_pending}" ]]
  ! compgen -G "${error_hub_state_directory}/deploy-request.processing.*" >/dev/null
}

error_hub_require_v9_same_unit_and_edge_assets() {
  local eh_old="$1" eh_candidate="$2" eh_name eh_path
  local -a eh_names=(caddy-sentrybox.caddy caddy-sentrybox-deploy.caddy caddy-sentrybox-maintenance.caddy)
  for eh_path in "${eh_old}"/{*.service,*.socket,*.timer,*.sysusers.conf} \
    "${eh_candidate}"/{*.service,*.socket,*.timer,*.sysusers.conf}; do
    if [[ -e "${eh_path}" || -L "${eh_path}" ]]; then
      eh_names+=("${eh_path##*/}")
    fi
  done
  for eh_name in "${eh_names[@]}"; do
    [[ -f "${eh_old}/${eh_name}" && ! -L "${eh_old}/${eh_name}" ]]
    [[ -f "${eh_candidate}/${eh_name}" && ! -L "${eh_candidate}/${eh_name}" ]]
    cmp -s "${eh_old}/${eh_name}" "${eh_candidate}/${eh_name}"
  done
}

error_hub_install_v9_control_only() (
  set -euo pipefail
  umask 077
  [[ "$#" == 4 ]] || exit 2
  local eh_old_sha="$1" eh_sha="$2" eh_index="$3" eh_nonce="$4"
  error_hub_require_sha "${eh_old_sha}"
  error_hub_require_sha "${eh_sha}"
  [[ "${eh_old_sha}" != "${eh_sha}" && "${eh_index}" =~ ^sha256:[a-f0-9]{64}$ ]]
  [[ "${eh_nonce}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$ ]]
  [[ "${script_directory}" == "${error_hub_control_root}/releases/${eh_sha}/deploy/home-dev" ]]
  error_hub_require_root_private_directory "${error_hub_state_directory}" "SentryBox deployment state directory"
  [[ ! -L "${error_hub_state_directory}/install.lock" && ! -L "${error_hub_lock_file}" ]]
  exec 8>>"${error_hub_state_directory}/install.lock"
  flock -n 8
  exec 9>>"${error_hub_lock_file}"
  flock -n 9

  error_hub_require_v9_intake_held "${eh_nonce}"
  error_hub_read_state "${error_hub_current_state}"
  [[ "${ERROR_HUB_STATE_SHA}" == "${eh_old_sha}" ]]
  readonly eh_selector="${error_hub_control_root}/current"
  readonly eh_old_assets="${error_hub_control_root}/releases/${eh_old_sha}/deploy/home-dev"
  [[ -L "${eh_selector}" && -d "${eh_old_assets}" ]]
  local eh_selected
  eh_selected="$(readlink -- "${eh_selector}")"
  [[ "${eh_selected}" == "releases/${eh_old_sha}" || "${eh_selected}" == "releases/${eh_sha}" ]]
  error_hub_require_v9_same_unit_and_edge_assets "${eh_old_assets}" "${script_directory}"
  [[ "$(error_hub_canonical_main)" == "${eh_sha}"$'\trefs/heads/main' ]]
  [[ "$("${script_directory}/approved-release.sh" "${eh_sha}")" == "${eh_index}" ]]
  error_hub_v9_pin_read

  if [[ -n "${error_hub_v9_pinned_sha}" ]]; then
    error_hub_v9_pin_expect "${eh_sha}" "${eh_index}"
    [[ "${error_hub_v9_pinned_nonce}" == "${eh_nonce}" ]]
  else
    [[ "${eh_selected}" == "releases/${eh_old_sha}" ]]
    local eh_pin_staging
    eh_pin_staging="$(mktemp "${error_hub_state_directory}/.provision-v9-rollout.pin.XXXXXX")"
    printf 'v1 %s %s %s\n' "${eh_sha}" "${eh_index}" "${eh_nonce}" >"${eh_pin_staging}"
    sync -f "${eh_pin_staging}"
    mv -nT -- "${eh_pin_staging}" "${error_hub_v9_pin}"
    [[ ! -e "${eh_pin_staging}" && ! -L "${eh_pin_staging}" ]]
    error_hub_v9_pin_read
    error_hub_v9_pin_expect "${eh_sha}" "${eh_index}"
    [[ "${error_hub_v9_pinned_nonce}" == "${eh_nonce}" ]]
  fi

  sync -f "${error_hub_state_directory}"
  if [[ "${eh_selected}" == "releases/${eh_old_sha}" ]]; then
    # Interruption leaves the previous selector with both intake units held,
    # or the new selector with an already durable pin. Retry only this tuple.
    error_hub_require_v9_intake_held "${eh_nonce}"
    [[ "$(readlink -- "${eh_selector}")" == "${eh_selected}" ]]
    local eh_new
    eh_new="$(mktemp -d "${error_hub_control_root}/.provision-v9-selector.XXXXXX")"
    trap 'rm -f -- "${eh_new}/current"; rmdir -- "${eh_new}"' EXIT
    ln -s -- "releases/${eh_sha}" "${eh_new}/current"
    mv -fT -- "${eh_new}/current" "${eh_selector}"
  fi
  sync -f "${error_hub_control_root}"
  [[ "$(readlink -- "${eh_selector}")" == "releases/${eh_sha}" ]]
  printf 'Pinned control selected; deploy intake remains held.\n'
)
