#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034,SC2154
set -euo pipefail

# Execute only as root inside a dedicated, network-disabled disposable image.
[[ "${1:-}" == /fixture-launcher && -f /fixture-launcher && ${EUID} == 0 ]] || exit 1
directory="$(mktemp -d)"
readonly directory
trap 'rm -rf -- "${directory}"' EXIT
error_hub_prefix=""
error_hub_state_directory="${directory}/state"
error_hub_routing_pending="${error_hub_state_directory}/deploy-routing.pending"
error_hub_deploy_credentials_directory="${directory}/etc"
error_hub_lock_file="${error_hub_state_directory}/deployment.lock"
error_hub_current_state="${error_hub_state_directory}/current.env"
error_hub_data_directory="${directory}/data"
error_hub_database="${error_hub_data_directory}/error-hub.sqlite"
error_hub_project_config="${error_hub_deploy_credentials_directory}/mixed.json"
error_hub_project_profile=home-dev-mixed
ERROR_HUB_STATE_PRIVATE_ORIGIN=https://private.example.test:8443
printf -v fixture_container '%064d' 1
printf -v image 'sha256:%064d' 2
ERROR_HUB_STATE_IMAGE="ghcr.io/pbuchman/sentrybox@${image}"
printf -v ERROR_HUB_STATE_SHA '%040d' 3
mkdir -m 0700 "${error_hub_state_directory}" "${error_hub_deploy_credentials_directory}" "${error_hub_data_directory}"
(umask 077; : >"${error_hub_lock_file}"; : >"${error_hub_database}"; : >"${error_hub_project_config}")
authority="${error_hub_deploy_credentials_directory}/production-project-operator.json"
: >"${authority}"
chown 0:1000 "${authority}"
chmod 0640 "${authority}"
mock_calls="${directory}/calls"
: >"${mock_calls}"

error_hub_require_root_private_directory() { [[ -d "$1" && ! -L "$1" && "$(stat -c '%a:%u:%g' "$1")" == 700:0:0 ]]; }
error_hub_require_root_private_file() { [[ -f "$1" && ! -L "$1" && "$(stat -c '%a:%u:%g:%h' "$1")" == 600:0:0:1 ]]; }
error_hub_read_state() {
  [[ -z "${DOCKER_CUSTOM_HEADERS:-}" && -z "${COMPOSE_PROJECT_NAME:-}" &&
    "${DOCKER_HOST}" == unix:///var/run/docker.sock ]] || return 1
  printf '%s\n' state >>"${mock_calls}"; }
error_hub_provision_image_admitted() { [[ "${scenario}" != wrong_release ]]; }
error_hub_select_project_config() { :; }
error_hub_docker_compose() { printf '%s\n' "${fixture_container}"; }
python3() { cat >/dev/null; [[ "${scenario}" != authority_mounted ]]; }
error_hub_probe_ready() { [[ "$1" == "${ERROR_HUB_STATE_PRIVATE_ORIGIN}" ]]; }
docker() {
  case "$1 $2" in
    "image inspect") printf '%s\n' "${image}" ;;
    "inspect --format")
      case "$3" in
        '{{.Image}}') printf '%s\n' "${image}" ;;
        '{{.State.Running}} {{.State.Health.Status}}') echo 'true healthy' ;;
        '{{.Config.User}}') echo '1000:1000' ;;
        '{{json .Mounts}}') echo '[]' ;;
        '{{.State.StartedAt}}')
          if [[ "${scenario}" == lost_lock ]]; then flock -u 9; fi
          echo 'synthetic boot identity'
          ;;
        *) return 1 ;;
      esac
      ;;
    "exec ${fixture_container}") sha256sum -- "${error_hub_project_config}" ;;
    "run --rm")
      grep -Eq '^lock:.*FLOCK[[:space:]]+ADVISORY[[:space:]]+WRITE[[:space:]]' "/proc/${BASHPID}/fdinfo/9"
      printf '%s\n' ran >>"${mock_calls}"
      ;;
    *) return 1 ;;
  esac
}
# shellcheck disable=SC1091
source /fixture-launcher

export DOCKER_CUSTOM_HEADERS=untrusted COMPOSE_PROJECT_NAME=untrusted DOCKER_HOST=tcp://invalid.example:1234

scenario=fake_root
error_hub_prefix="${directory}"
if error_hub_production_project reserve; then exit 1; fi
[[ ! -s "${mock_calls}" ]]
error_hub_prefix=""

scenario=routing_pending
: >"${error_hub_routing_pending}"
if error_hub_production_project reserve; then exit 1; fi
[[ ! -s "${mock_calls}" ]]
rm -- "${error_hub_routing_pending}"

scenario=concurrent
exec 8<"${error_hub_lock_file}"
flock -n 8
if error_hub_production_project reserve; then exit 1; fi
[[ ! -s "${mock_calls}" ]]
flock -u 8
exec 8<&-

for scenario in wrong_release authority_mounted lost_lock; do
  : >"${mock_calls}"
  if error_hub_production_project reserve; then exit 1; fi
  if grep -Fxq ran "${mock_calls}"; then exit 1; fi
done

scenario=valid
: >"${mock_calls}"
error_hub_production_project reserve
[[ "$(grep -Fxc ran "${mock_calls}")" == 1 ]]
