#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly script_directory
# shellcheck source=deploy/home-dev/common.sh
source "${script_directory}/common.sh"
readonly database_operations="${script_directory}/database-operations.mjs"

readonly candidate_image="${1:-}"
error_hub_require_immutable_image "${candidate_image}"

if [[ "${ERROR_HUB_AUTH_MODE-google}" != "google" ]]; then
  printf 'Home Dev requires the google authentication profile.\n' >&2
  exit 1
fi
error_hub_require_private_origin "${ERROR_HUB_PRIVATE_ORIGIN:-}"
export ERROR_HUB_PRIVATE_ORIGIN

for executable in docker df ss stat; do
  error_hub_require_command "${executable}"
done

runtime_uid="${ERROR_HUB_RUNTIME_UID:-1000}"
runtime_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
readonly runtime_uid runtime_gid
if [[ ! "${runtime_uid}" =~ ^[1-9][0-9]*$ \
  || ! "${runtime_gid}" =~ ^[1-9][0-9]*$ ]]; then
  printf 'Preflight requires a numeric non-root runtime UID and GID.\n' >&2
  exit 1
fi

error_hub_select_project_config

for required_path in \
  "${error_hub_control_assets}" \
  "${error_hub_service_root}" \
  "${error_hub_data_directory}" \
  "${error_hub_environment_file}" \
  "${error_hub_runtime_environment_file}" \
  "${error_hub_compose_file}" \
  "${error_hub_project_config}"; do
  if [[ ! -e "${required_path}" ]]; then
    printf 'Required Home Dev path is missing: %s\n' "${required_path}" >&2
    exit 1
  fi
done

error_hub_require_runtime_environment
error_hub_require_service_credentials

readonly auth_directory="${error_hub_service_root}/auth"
readonly session_directory="${error_hub_service_root}/sessions"
for directory in "${auth_directory}" "${session_directory}"; do
  if [[ -L "${error_hub_service_root}" || ! -d "${directory}" || -L "${directory}" \
    || "$(stat -c '%a:%u' "${directory}")" != "700:${runtime_uid}" ]]; then
    printf 'SentryBox auth and session directories must be runtime-owned directories with mode 0700.\n' >&2
    exit 1
  fi
done

error_hub_require_free_space "${error_hub_service_root}"

docker info >/dev/null
docker compose version >/dev/null

docker run --rm \
  --user "${runtime_uid}:${runtime_gid}" \
  --network none \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --label sentrybox-check=auth-config \
  --mount "type=bind,src=${auth_directory},dst=/run/sentrybox-auth,readonly" \
  --env ERROR_HUB_AUTH_MODE=google \
  --env ERROR_HUB_PRIVATE_ORIGIN \
  --env ERROR_HUB_GOOGLE_CONFIG_FILE=/run/sentrybox-auth/google.json \
  --env ERROR_HUB_MACHINE_REGISTRY_PATH=/run/sentrybox-auth/machines.json \
  --env ERROR_HUB_SESSION_PATH=/sessions/sessions.sqlite \
  --env ERROR_HUB_DATABASE_PATH=/data/error-hub.sqlite \
  --entrypoint node \
  "${candidate_image}" \
  --input-type=module -e 'import { loadAuth } from "./dist/src/auth/config.js"; loadAuth(process.env);' >/dev/null

listener_output="$(ss -H -ltn 2>/dev/null || true)"
for port in 8140 8141 8142; do
  if printf '%s\n' "${listener_output}" | awk -v port=":${port}" '$4 ~ port "$" { found=1 } END { exit(found ? 0 : 1) }'; then
    container_id="$(
      ERROR_HUB_IMAGE="${candidate_image}" \
        error_hub_docker_compose ps -q sentrybox
    )"
    if [[ -z "${container_id}" ]]; then
      printf 'Port %s is occupied by a process outside SentryBox Compose.\n' "${port}" >&2
      exit 1
    fi
    bindings="$(docker inspect --format '{{json .HostConfig.PortBindings}}' "${container_id}")"
    if [[ "${bindings}" != *"\"HostIp\":\"127.0.0.1\""* \
      || "${bindings}" != *"\"HostPort\":\"${port}\""* ]]; then
      printf 'Port %s is not owned by the loopback-only SentryBox container.\n' "${port}" >&2
      exit 1
    fi
  fi
done

docker run --rm --interactive \
  --user "${runtime_uid}:${runtime_gid}" \
  --network none \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --tmpfs /tmp:size=16m,mode=1777 \
  --label sentrybox-check=runtime-write \
  --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
  --entrypoint node \
  "${candidate_image}" \
  --input-type=module - runtime-write \
  <"${database_operations}" >/dev/null

error_hub_validate_project_config "${candidate_image}"

error_hub_recover_synthetic_public_check "${candidate_image}"
if [[ -f "${error_hub_database}" ]]; then
  error_hub_validate_database_profile "${candidate_image}" "${error_hub_project_profile}" preflight-integrity
fi

printf 'SentryBox preflight passed.\n'
