#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2154
# Loaded by the canonical protected runtime entrypoint; never run directly.

error_hub_production_project() (
  set -euo pipefail
  local operation="${1:-}" operation_id="${2:-}" output="${3:-}"
  local authority="${error_hub_deploy_credentials_directory}/production-project-operator.json"
  local receipts="${error_hub_state_directory}/production-project-receipts"
  local mounted_config=/run/config/sentrybox-projects.json
  local mounted_authority=/run/operator-authority/production-project.json
  local mounted_receipts=/run/operator-receipts
  local image_id container mounts uid_gid old_start new_start digest mounted_digest
  local -a arguments=() receipt_mount=()

  (( EUID == 0 )) && [[ -z "${error_hub_prefix}" ]] || return 1
  local shell_variable
  while IFS= read -r shell_variable; do
    case "${shell_variable}" in DOCKER_*|COMPOSE_*) unset "${shell_variable}" ;; esac
  done < <(compgen -v)
  export DOCKER_HOST=unix:///var/run/docker.sock
  case "${operation}" in
    reserve) (( $# == 1 )) || return 2 ;;
    issue|disable)
      [[ "${operation_id}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$ ]] || return 2
      arguments=(--operation-id "${operation_id}")
      if [[ "${operation}" == issue ]]; then
        (( $# == 3 )) && [[ "${output}" =~ ^[a-z0-9][a-z0-9-]{0,62}\.json$ ]] || return 2
        arguments+=(--out "${output}")
      else
        (( $# == 2 )) || return 2
      fi
      ;;
    *) return 2 ;;
  esac

  # No state reads, secret mounts, or Docker mutation before owning the canonical lock.
  error_hub_require_root_private_directory "${error_hub_state_directory}" "SentryBox state" || return 1
  error_hub_require_root_private_file "${error_hub_lock_file}" "SentryBox deployment lock" || return 1
  exec 9<"${error_hub_lock_file}"
  flock -n 9 || { printf 'Another deployment or operator holds the SentryBox lock.\n' >&2; return 1; }
  check_operator_lock() {
    [[ "/proc/${BASHPID}/fd/9" -ef "${error_hub_lock_file}" && ! -L "${error_hub_lock_file}" ]] &&
      grep -Eq '^lock:.*FLOCK[[:space:]]+ADVISORY[[:space:]]+WRITE[[:space:]]' "/proc/${BASHPID}/fdinfo/9"
  }
  check_operator_lock || return 1
  [[ ! -e "${error_hub_routing_pending}" && ! -L "${error_hub_routing_pending}" ]] || return 1
  error_hub_read_state "${error_hub_current_state}" || return 1
  error_hub_provision_image_admitted "${ERROR_HUB_STATE_IMAGE}" "${ERROR_HUB_STATE_SHA}" \
    "${ERROR_HUB_STATE_IMAGE##*@}" || return 1
  error_hub_select_project_config || return 1
  [[ "${error_hub_project_profile}" == home-dev-mixed ]] || return 1
  [[ -f "${error_hub_database}" && ! -L "${error_hub_database}" &&
    -d "${error_hub_data_directory}" && ! -L "${error_hub_data_directory}" ]] || return 1

  container="$(ERROR_HUB_IMAGE="${ERROR_HUB_STATE_IMAGE}" ERROR_HUB_PRIVATE_ORIGIN="${ERROR_HUB_STATE_PRIVATE_ORIGIN}" \
    ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_project_config}" error_hub_docker_compose ps --status running -q sentrybox)" || return 1
  [[ "${container}" =~ ^[a-f0-9]{64}$ ]] || return 1
  image_id="$(docker image inspect --format '{{.Id}}' "${ERROR_HUB_STATE_IMAGE}")" || return 1
  [[ "${image_id}" =~ ^sha256:[a-f0-9]{64}$ &&
    "$(docker inspect --format '{{.Image}}' "${container}")" == "${image_id}" ]] || return 1
  [[ "$(docker inspect --format '{{.State.Running}} {{.State.Health.Status}}' "${container}")" == 'true healthy' ]] || return 1
  uid_gid="$(docker inspect --format '{{.Config.User}}' "${container}")" || return 1
  [[ "${uid_gid}" =~ ^[1-9][0-9]*:[1-9][0-9]*$ &&
    -f "${authority}" && ! -L "${authority}" &&
    "$(stat -c '%a:%u:%g:%h' "${authority}")" == "640:0:${uid_gid#*:}:1" ]] || return 1
  if [[ "${operation}" == issue ]]; then
    [[ -d "${receipts}" && ! -L "${receipts}" &&
      "$(stat -c '%a:%u:%g' "${receipts}")" == "700:${uid_gid}" ]] || return 1
    receipt_mount=(--mount "type=bind,src=${receipts},dst=${mounted_receipts}")
  fi

  mounts="$(docker inspect --format '{{json .Mounts}}' "${container}")" || return 1
  printf '%s' "${mounts}" | python3 -I -c '
import json, os, sys
config, data, authority, receipts = map(os.path.realpath, sys.argv[1:])
def intersects(a, b):
    return any(os.path.commonpath((a,b)) == x for x in (a,b))
mounts = json.load(sys.stdin)
known = {(config, "/run/config/sentrybox-projects.json", False),
         (data, "/data", True)}
observed = {(os.path.realpath(x["Source"]), x["Destination"], x["RW"]) for x in mounts}
if not known <= observed or any(intersects(p, k) for p, _, _ in observed for k in (authority,receipts)):
    sys.exit(1)
' "${error_hub_project_config}" "${error_hub_data_directory}" "${authority}" "${receipts}" || return 1

  digest="$(sha256sum -- "${error_hub_project_config}")" || return 1
  mounted_digest="$(docker exec "${container}" sha256sum -- "${mounted_config}")" || return 1
  [[ "${digest%% *}" == "${mounted_digest%% *}" ]] || return 1
  old_start="$(docker inspect --format '{{.State.StartedAt}}' "${container}")" || return 1
  [[ -n "${old_start}" ]] && check_operator_lock || return 1

  docker run --rm --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --pids-limit 32 --memory 128m --user "${uid_gid}" \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
    --mount "type=bind,src=${error_hub_project_config},dst=${mounted_config},readonly" \
    --mount "type=bind,src=${authority},dst=${mounted_authority},readonly" \
    "${receipt_mount[@]}" --entrypoint node "${image_id}" \
    scripts/admin/operator-production-project.mjs "${operation}" "${arguments[@]}" || return 1

  new_start="$(docker inspect --format '{{.State.StartedAt}}' "${container}")" || return 1
  [[ "${old_start}" == "${new_start}" ]] || { printf 'Live container changed; reconcile the exact operator operation.\n' >&2; return 1; }
  curl --silent --show-error --fail --max-time 10 --output /dev/null \
    --header "Host: ${ERROR_HUB_STATE_PRIVATE_ORIGIN#https://}" http://127.0.0.1:8141/health/ready
)
