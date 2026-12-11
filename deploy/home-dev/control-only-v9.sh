#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2154
# Only sourced by the early root-owned installer branch.
# shellcheck source=deploy/home-dev/rollout-pin.sh
source "${script_directory}/rollout-pin.sh"

error_hub_require_v9_loaded_hold() {
  local eh_unit="$1" eh_object
  case "${eh_unit}" in
    sentrybox-deploy-webhook.service) eh_object=sentrybox_2ddeploy_2dwebhook_2eservice ;;
    sentrybox-deploy-request.socket) eh_object=sentrybox_2ddeploy_2drequest_2esocket ;;
    *) return 1 ;;
  esac
  busctl --system --json=short get-property org.freedesktop.systemd1 \
    "/org/freedesktop/systemd1/unit/${eh_object}" org.freedesktop.systemd1.Unit Conditions \
    | jq -e --arg hold '/var/lib/sentrybox-deploy/provision-v9-rollout.hold' '
      .type == "a(sbbsi)" and
      ([.data[] | select(.[0] == "ConditionPathExists" and .[1] == false and .[2] == true and .[3] == $hold)] | length == 1)
    ' >/dev/null
}

error_hub_require_v9_no_request_instances() {
  local eh_search eh_dir eh_entry
  local -a eh_lookup
  eh_search="$(systemctl show --property=UnitPath --value)"
  [[ -n "${eh_search}" && "${eh_search}" != *$'\n'* ]]
  read -r -a eh_lookup <<<"${eh_search}"
  for eh_dir in "${eh_lookup[@]}"; do
    case "${eh_dir}" in
      /etc/systemd/system|/etc/systemd/system.control|/etc/systemd/system.attached|\
      /run/systemd/system|/run/systemd/system.control|/run/systemd/system.attached|/run/systemd/transient|\
      /run/systemd/generator|/run/systemd/generator.early|/run/systemd/generator.late|\
      /usr/lib/systemd/system|/lib/systemd/system|/usr/local/lib/systemd/system) ;;
      *) return 1 ;;
    esac
    for eh_entry in "${error_hub_prefix}${eh_dir}"/sentrybox-deploy-request@*.service{,.d}; do
      [[ -e "${eh_entry}" || -L "${eh_entry}" ]] || continue
      [[ "${eh_entry}" == "${error_hub_prefix}/etc/systemd/system/sentrybox-deploy-request@.service" ]] || return 1
    done
  done
}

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
    error_hub_require_v9_loaded_hold "${eh_unit}"
  done
  for eh_unit in sentrybox-deploy-webhook.service sentrybox-deploy-request.socket sentrybox-deploy.service sentrybox-deploy-bootstrap.service; do
    eh_status="$(systemctl show "${eh_unit}" --property=ActiveState --value)"
    [[ "${eh_status}" == inactive ]]
  done
  [[ "$(systemctl show sentrybox.service --property=ActiveState --value)" == active ]]
  eh_active_requests="$(systemctl list-units 'sentrybox-deploy-request@*.service' --state=active,activating,deactivating --no-legend --plain --no-pager)"
  [[ -z "${eh_active_requests}" ]]
  error_hub_require_v9_no_request_instances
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

error_hub_require_v9_effective_cmd() {
  local eh_unit="$1" eh_property="$2" eh_expected="$3" eh_live
  eh_live="$(systemctl show "${eh_unit}" --property="${eh_property}" --value)"
  if [[ -z "${eh_expected}" ]]; then
    [[ -z "${eh_live}" ]]
  else
    [[ "${eh_live}" == "{ path=${eh_expected%% *} ; argv[]=${eh_expected} ; ignore_errors=no ; "* &&
      "${eh_live}" != *$'\n'* && "${eh_live}" != *"} {"* ]]
  fi
}

error_hub_require_v9_effective_assets() {
  local eh_old="$1" eh_unit eh_name eh_installed eh_dropin eh_start eh_reload eh_stop eh_post
  local eh_current='/opt/sentrybox-control/current/deploy/home-dev'
  for eh_unit in sentrybox.service sentrybox-deploy.service sentrybox-deploy-webhook.service \
    sentrybox-deploy-request@guard-inspect.service sentrybox-deploy-bootstrap.service sentrybox-deploy-request.socket; do
    eh_name="${eh_unit}"
    if [[ "${eh_unit}" == sentrybox-deploy-request@guard-inspect.service ]]; then eh_name=sentrybox-deploy-request@.service; fi
    eh_installed="${error_hub_prefix}/etc/systemd/system/${eh_name}"
    [[ -f "${eh_installed}" && ! -L "${eh_installed}" ]]
    [[ "$(stat -c '%a:%u:%g:%h' "${eh_installed}")" == '644:0:0:1' ]]
    cmp -s "${eh_installed}" "${eh_old}/${eh_name}"
    [[ "$(systemctl show "${eh_unit}" --property=FragmentPath --value)" == "${eh_installed}" ]]
    eh_dropin=""
    case "${eh_unit}" in
      sentrybox-deploy-webhook.service|sentrybox-deploy-request.socket)
        eh_dropin="${eh_installed}.d/90-provision-v9-rollout-hold.conf" ;;
    esac
    [[ "$(systemctl show "${eh_unit}" --property=DropInPaths --value)" == "${eh_dropin}" ]]
    [[ "${eh_unit}" != *.socket ]] || continue
    [[ "$(systemctl show "${eh_unit}" --property=WorkingDirectory --value)" == "${eh_current}" ]]
    eh_reload=""; eh_stop=""; eh_post=""
    case "${eh_unit}" in
      sentrybox.service)
        eh_start="${eh_current}/runtime.sh start"
        eh_reload="${eh_current}/runtime.sh reload"
        eh_stop="${eh_current}/runtime.sh stop" ;;
      sentrybox-deploy.service)
        eh_start="${eh_current}/deploy.sh"
        eh_post="${eh_current}/deploy.sh --reconcile-route" ;;
      sentrybox-deploy-webhook.service)
        eh_start="/opt/nodejs/current/bin/node --jitless ${eh_current}/deploy-webhook.mjs" ;;
      sentrybox-deploy-request@guard-inspect.service)
        eh_start="/usr/bin/python3 -I ${eh_current}/deploy-request.py" ;;
      sentrybox-deploy-bootstrap.service)
        eh_start="/opt/nodejs/current/bin/node --jitless ${eh_current}/bootstrap-release.mjs" ;;
    esac
    error_hub_require_v9_effective_cmd "${eh_unit}" ExecStart "${eh_start}"
    error_hub_require_v9_effective_cmd "${eh_unit}" ExecReload "${eh_reload}"
    error_hub_require_v9_effective_cmd "${eh_unit}" ExecStop "${eh_stop}"
    error_hub_require_v9_effective_cmd "${eh_unit}" ExecStopPost "${eh_post}"
    for eh_name in ExecCondition ExecStartPre ExecStartPost; do
      error_hub_require_v9_effective_cmd "${eh_unit}" "${eh_name}" ""
    done
  done
  for eh_installed in "${error_hub_caddy_fragment}" "${error_hub_caddy_deploy_fragment}"; do
    [[ -f "${eh_installed}" && ! -L "${eh_installed}" ]]
    [[ "$(stat -c '%a:%u:%g:%h' "${eh_installed}")" == '644:0:0:1' ]]
    cmp -s "${eh_installed}" "${eh_old}/caddy-${eh_installed##*/}"
  done
}

error_hub_require_v9_old_runtime_healthy() {
  local eh_container eh_identity
  eh_container="$(docker ps --no-trunc --filter label=com.docker.compose.project=sentrybox \
    --filter label=com.docker.compose.service=sentrybox --format '{{.ID}}')"
  [[ "${eh_container}" =~ ^[a-f0-9]{64}$ ]]
  eh_identity="$(docker inspect --type container \
    --format '{{.Config.Image}} {{.State.Status}} {{.State.Health.Status}}' "${eh_container}")"
  [[ "${eh_identity}" == "${ERROR_HUB_STATE_IMAGE} running healthy" ]]
  curl --noproxy '*' --fail --silent --show-error --connect-timeout 2 --max-time 5 \
    --header "Host: ${ERROR_HUB_STATE_PRIVATE_ORIGIN#https://}" http://127.0.0.1:8141/health/ready \
    | jq -e '.status == "ready"' >/dev/null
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
  error_hub_require_v9_effective_assets "${eh_old_assets}"
  error_hub_require_v9_old_runtime_healthy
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
  error_hub_require_v9_intake_held "${eh_nonce}"
  error_hub_require_v9_effective_assets "${eh_old_assets}"
  error_hub_require_v9_old_runtime_healthy
  printf 'Pinned control selected; deploy intake remains held.\n'
)
