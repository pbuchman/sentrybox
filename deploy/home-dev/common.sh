#!/usr/bin/env bash
# shellcheck disable=SC2034 # This file exposes constants and state to sourcing scripts.

if [[ -n "${ERROR_HUB_TEST_ROOT:-}" ]]; then
  if [[ "${ERROR_HUB_TEST_MODE:-}" != "1" \
    || "${ERROR_HUB_TEST_ROOT}" != /tmp/* \
    || "${ERROR_HUB_TEST_ROOT}" == *".."* \
    || ! -d "${ERROR_HUB_TEST_ROOT}" ]]; then
    printf 'ERROR_HUB_TEST_ROOT is allowed only for an explicit disposable test root.\n' >&2
    exit 1
  fi
  readonly error_hub_prefix="${ERROR_HUB_TEST_ROOT}"
else
  readonly error_hub_prefix=""
fi

readonly error_hub_control_root="${error_hub_prefix}/opt/sentrybox-control"
if [[ -n "${error_hub_prefix}" ]]; then
  readonly error_hub_control_assets="${error_hub_control_root}/current/deploy/home-dev"
else
  error_hub_control_assets="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)" || exit
  readonly error_hub_control_assets
fi
readonly error_hub_service_root="${error_hub_prefix}/var/lib/sentrybox"
readonly error_hub_deploy_credentials_directory="${error_hub_prefix}/etc/sentrybox"
readonly error_hub_probe_directory="${error_hub_deploy_credentials_directory}/probes"
readonly error_hub_webhook_credential="${error_hub_deploy_credentials_directory}/github-webhook-secret"
readonly error_hub_environment_file="${error_hub_service_root}/env"
readonly error_hub_data_directory="${error_hub_service_root}/data"
readonly error_hub_database="${error_hub_data_directory}/error-hub.sqlite"
readonly error_hub_backup_directory="${error_hub_prefix}/var/lib/sentrybox/backups"
readonly error_hub_state_directory="${error_hub_prefix}/var/lib/sentrybox-deploy"
readonly error_hub_runtime_environment_file="${error_hub_state_directory}/runtime.env"
readonly error_hub_required_secret_references="CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD"
readonly error_hub_lock_file="${error_hub_state_directory}/deployment.lock"
readonly error_hub_request_file="${error_hub_state_directory}/deploy-request.json"
readonly error_hub_current_state="${error_hub_state_directory}/current.env"
readonly error_hub_previous_state="${error_hub_state_directory}/previous.env"
readonly error_hub_routing_pending="${error_hub_state_directory}/deploy-routing.pending"
readonly error_hub_backup_state_file="${error_hub_state_directory}/backup.state"
readonly error_hub_backup_success_file="${error_hub_state_directory}/backup.success"
readonly error_hub_restore_attempt_file="${error_hub_state_directory}/restore-test.attempt"
readonly error_hub_restore_success_file="${error_hub_state_directory}/restore-test.success"
readonly error_hub_monitor_baseline_file="${error_hub_state_directory}/monitor-baseline"
readonly error_hub_compose_file="${error_hub_control_assets}/compose.yaml"
# Non-start operations interpolate the bundled path without inspecting host metadata.
# Compose stop addresses the existing service and does not change its mounts.
readonly error_hub_mixed_project_config="${error_hub_deploy_credentials_directory}/mixed-projects.json"
readonly error_hub_legacy_project_config="${error_hub_control_assets}/config.example.json"
export ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_legacy_project_config}"

error_hub_select_project_config() {
  local eh_project_parent eh_project_parent_attributes
  if [[ -e "${error_hub_mixed_project_config}" || -L "${error_hub_mixed_project_config}" ]]; then
    if [[ ! -f "${error_hub_mixed_project_config}" || -L "${error_hub_mixed_project_config}" \
      || -L "${error_hub_deploy_credentials_directory}" || -L "${error_hub_prefix}/etc" ]]; then
      printf 'Mixed project manifest and parent directories must not be symlinks.\n' >&2
      return 1
    fi
    if [[ "$(stat -c '%a:%u:%g:%h' "${error_hub_mixed_project_config}")" != "644:0:0:1" ]]; then
      printf 'Mixed project manifest must be root-owned, mode 0644 and singly linked.\n' >&2
      return 1
    fi
    for eh_project_parent in "${error_hub_deploy_credentials_directory}" "${error_hub_prefix}/etc"; do
      eh_project_parent_attributes="$(stat -c '%a:%u:%g' "${eh_project_parent}")"
      if [[ ! "${eh_project_parent_attributes}" =~ ^[0-7][0145][0145]:0:0$ ]]; then
        printf 'Mixed project manifest parents must be root-owned and not group/world writable.\n' >&2
        return 1
      fi
    done
    error_hub_project_config="${error_hub_mixed_project_config}"
    error_hub_project_profile="home-dev-mixed"
  else
    error_hub_project_config="${error_hub_control_assets}/config.example.json"
    error_hub_project_profile="home-dev"
  fi
}

# Run only under the caller's existing root deployment/maintenance lock.
error_hub_provision_state() {
  local eh_image="$1" eh_uid="${ERROR_HUB_RUNTIME_UID:-1000}" eh_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
  if [[ ! -e "${error_hub_database}" && ! -L "${error_hub_database}" ]]; then
    printf 'absent'
    return 0
  fi
  [[ -f "${error_hub_database}" && ! -L "${error_hub_database}" ]] || return 1
  [[ "${eh_uid}" =~ ^[1-9][0-9]*$ && "${eh_gid}" =~ ^[1-9][0-9]*$ ]] || return 1
  docker run --rm --interactive --label sentrybox-check=provision-inspect \
    --user "${eh_uid}:${eh_gid}" --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" --entrypoint node "${eh_image}" \
    --input-type=module - provision-inspect <"${error_hub_database_operations}"
}

error_hub_pause_project_provision() {
  local eh_image="$1" eh_state eh_uid="${ERROR_HUB_RUNTIME_UID:-1000}" eh_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
  error_hub_provision_previous=""
  error_hub_provision_transition=""
  eh_state="$(error_hub_provision_state "${eh_image}")" || return 1
  [[ "${eh_state}" != "absent" ]] || return 0
  if [[ ! "${eh_state}" =~ ^ready\ ([a-f0-9]{64})$ ]]; then
    printf 'Runtime project creation is already fenced or unverified. Use explicit protected recovery.\n' >&2
    return 1
  fi
  error_hub_provision_previous="${BASH_REMATCH[1]}"
  IFS= read -r error_hub_provision_transition </proc/sys/kernel/random/uuid || return 1
  [[ "${error_hub_provision_transition}" =~ ^[a-f0-9-]{36}$ ]] || return 1
  docker run --rm --label sentrybox-check=provision-pause \
    --user "${eh_uid}:${eh_gid}" --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" --entrypoint node "${eh_image}" \
    scripts/admin/project-provision-control.mjs pause --database /data/error-hub.sqlite \
    --previous-sha256 "${error_hub_provision_previous}" --transition-id "${error_hub_provision_transition}" >/dev/null
}

# Automatic recovery must inherit the same exclusive open description from
# the still-running deploy parent, not acquire a new lock or trust ambient state.
error_hub_require_inherited_deploy_lock() {
  local eh_fd="/proc/$$/fd/9" eh_parent_fd="/proc/${PPID}/fd/9"
  local eh_info="/proc/$$/fdinfo/9" eh_parent_info="/proc/${PPID}/fdinfo/9"
  [[ -f "${error_hub_lock_file}" && ! -L "${error_hub_lock_file}" &&
     "${eh_fd}" -ef "${error_hub_lock_file}" &&
     "${eh_parent_fd}" -ef "${error_hub_lock_file}" ]] || return 1
  grep -Eq '^lock:.*FLOCK[[:space:]]+ADVISORY[[:space:]]+WRITE[[:space:]]' "${eh_info}" &&
    cmp -s "${eh_info}" "${eh_parent_info}"
}

error_hub_adopt_project_provision_pause() {
  local eh_image="$1" eh_digest="$2" eh_nonce="$3" eh_state
  eh_state="$(error_hub_provision_state "${eh_image}")" || return 1
  error_hub_provision_previous=""
  error_hub_provision_transition=""
  if [[ -z "${eh_digest}" && -z "${eh_nonce}" ]]; then
    [[ "${eh_state}" == absent ]]
    return
  fi
  [[ "${eh_digest}" =~ ^[a-f0-9]{64}$ &&
     "${eh_nonce}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$ &&
     "${eh_state}" == "paused ${eh_digest} ${eh_nonce}" ]] || return 1
  error_hub_provision_previous="${eh_digest}"
  error_hub_provision_transition="${eh_nonce}"
}

error_hub_verify_and_reopen_project_provision() {
  local eh_image="$1" eh_origin="$2" eh_expected="$3" eh_mounted
  [[ -n "${error_hub_provision_transition:-}" ]] || return 0
  [[ "${eh_expected}" =~ ^[a-f0-9]{64}$ ]] || return 1
  eh_mounted="$(ERROR_HUB_IMAGE="${eh_image}" ERROR_HUB_PRIVATE_ORIGIN="${eh_origin}" \
    ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_project_config}" \
    error_hub_docker_compose exec -T sentrybox sha256sum -- /run/config/sentrybox-projects.json)" || return 1
  [[ "${eh_mounted%% *}" == "${eh_expected}" ]] || return 1
  error_hub_probe_ready "${eh_origin}" || return 1
  # Only optional I/O can degrade to a healthy base with creation paused.
  # Verify the compatible app/manifest first. Also require the actual running
  # container's mount; good host metadata might return after a fallback start.
  if ! error_hub_provision_override "${eh_image}" ||
    ! ERROR_HUB_IMAGE="${eh_image}" ERROR_HUB_PRIVATE_ORIGIN="${eh_origin}" \
      ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_project_config}" \
      error_hub_docker_compose exec -T sentrybox test -r /run/secrets/sentrybox-project-provision >/dev/null 2>&1; then
    printf 'Runtime project creation remains paused; optional provisioning was not restored.\n' >&2
    return 0
  fi
  ERROR_HUB_IMAGE="${eh_image}" ERROR_HUB_PRIVATE_ORIGIN="${eh_origin}" \
    ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_project_config}" \
    error_hub_docker_compose exec -T sentrybox node scripts/admin/project-provision-control.mjs reopen \
    --database /data/error-hub.sqlite --config /run/config/sentrybox-projects.json \
    --previous-sha256 "${error_hub_provision_previous}" --transition-id "${error_hub_provision_transition}" \
    --mounted-sha256 "${eh_expected}" >/dev/null
}

error_hub_validate_project_config() {
  local eh_profile_image="$1"
  error_hub_require_immutable_image "${eh_profile_image}" || return $?
  error_hub_select_project_config || return $?
  local -a eh_binding_mount=() eh_binding_argument=()
  local eh_provision_state
  eh_provision_state="$(error_hub_provision_state "${eh_profile_image}")" || return 1
  if [[ "${error_hub_project_profile}" == "home-dev-mixed" || "${eh_provision_state}" != "absent" ]] &&
    [[ -e "${error_hub_database}" || -L "${error_hub_database}" ]]; then
    if [[ ! -f "${error_hub_database}" || -L "${error_hub_database}" ]]; then
      printf 'Mixed project bindings require a regular database.\n' >&2
      return 1
    fi
    local eh_uid="${ERROR_HUB_RUNTIME_UID:-1000}" eh_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
    if [[ ! "${eh_uid}" =~ ^[1-9][0-9]*$ || ! "${eh_gid}" =~ ^[1-9][0-9]*$ ]]; then
      printf 'Mixed project bindings require a numeric non-root runtime UID and GID.\n' >&2
      return 1
    fi
    # SQLite maintains WAL shared-memory bookkeeping even for SQL read-only connections.
    eh_binding_mount=(--user "${eh_uid}:${eh_gid}" --mount "type=bind,src=${error_hub_data_directory},dst=/data")
    eh_binding_argument=(--runtime-bindings /data/error-hub.sqlite)
  fi
  docker run --rm --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --tmpfs /tmp:size=16m,mode=1777 \
    --env "SENTRYBOX_PROJECT_PROFILE=${error_hub_project_profile}" \
    --mount "type=bind,src=${error_hub_project_config},dst=/run/config/projects.json,readonly" \
    "${eh_binding_mount[@]}" --entrypoint node "${eh_profile_image}" \
    scripts/admin/validate-project-config.mjs --config /run/config/projects.json "${eh_binding_argument[@]}" >/dev/null
}
error_hub_validate_database_profile() {
  local eh_check_image="$1" eh_check_profile="$2" eh_check_label="$3"
  local eh_check_uid="${ERROR_HUB_RUNTIME_UID:-1000}" eh_check_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
  if [[ ! "${eh_check_uid}" =~ ^[1-9][0-9]*$ || ! "${eh_check_gid}" =~ ^[1-9][0-9]*$ ]]; then
    printf 'Database profile checks require a numeric non-root runtime UID and GID.\n' >&2
    return 1
  fi
  docker run --rm --interactive --label "sentrybox-check=${eh_check_label}" \
    --user "${eh_check_uid}:${eh_check_gid}" --network none --read-only \
    --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp:size=16m,mode=1777 \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
    --entrypoint node "${eh_check_image}" \
    --input-type=module - preflight "${eh_check_profile}" \
    <"${error_hub_database_operations}" >/dev/null
}

readonly error_hub_database_operations="${error_hub_control_assets}/database-operations.mjs"
readonly error_hub_caddy_directory="${error_hub_prefix}/etc/caddy/Caddyfile.d"
readonly error_hub_caddy_fragment="${error_hub_caddy_directory}/sentrybox.caddy"
readonly error_hub_caddy_deploy_fragment="${error_hub_caddy_directory}/sentrybox-deploy.caddy"
readonly error_hub_caddy_normal_source="${error_hub_control_assets}/caddy-sentrybox.caddy"
readonly error_hub_caddy_maintenance_source="${error_hub_control_assets}/caddy-sentrybox-maintenance.caddy"
readonly error_hub_caddy_config="${error_hub_prefix}/etc/caddy/Caddyfile"
readonly error_hub_caddy_validation_root="${error_hub_state_directory}/caddy-validation"
readonly error_hub_caddy_validation_config="${error_hub_caddy_validation_root}/config"
readonly error_hub_caddy_validation_data="${error_hub_caddy_validation_root}/data"
readonly error_hub_repository="pbuchman/sentrybox"
readonly error_hub_workflow="Release SentryBox Image"
readonly error_hub_image_repository="ghcr.io/pbuchman/sentrybox"
readonly error_hub_system_node="${error_hub_prefix}/opt/nodejs/current/bin/node"
readonly error_hub_system_node_versions="v22.23.2 or v22.23.3"

# Compose reads the persistent runtime reference list through this path. Tests
# redirect it into their disposable prefix; production uses the canonical path.
export ERROR_HUB_RUNTIME_ENV_FILE="${error_hub_runtime_environment_file}"

error_hub_require_command() {
  local eh_command_name="$1"
  if ! command -v "${eh_command_name}" >/dev/null 2>&1; then
    printf 'Required executable is unavailable: %s\n' "${eh_command_name}" >&2
    return 1
  fi
}

error_hub_require_root_private_directory() {
  local eh_directory="$1"
  local eh_description="$2"
  local eh_attributes
  if [[ ! -d "${eh_directory}" || -L "${eh_directory}" ]]; then
    printf '%s must be a regular directory.\n' "${eh_description}" >&2
    return 1
  fi
  eh_attributes="$(stat -c '%a:%u:%g' "${eh_directory}")"
  if [[ "${eh_attributes}" != "700:0:0" ]]; then
    printf '%s must be root-owned with mode 0700.\n' "${eh_description}" >&2
    return 1
  fi
}

error_hub_require_root_private_file() {
  local eh_file="$1"
  local eh_description="$2"
  local eh_attributes
  if [[ ! -f "${eh_file}" || -L "${eh_file}" ]]; then
    printf '%s must be a regular file.\n' "${eh_description}" >&2
    return 1
  fi
  eh_attributes="$(stat -c '%a:%u:%g:%h' "${eh_file}")"
  if [[ "${eh_attributes}" != "600:0:0:1" ]]; then
    printf '%s must be root-owned, mode 0600, and singly linked.\n' \
      "${eh_description}" >&2
    return 1
  fi
}

error_hub_require_probe_header() {
  local eh_header="${error_hub_probe_directory}/$1.header"
  error_hub_require_root_private_directory "${error_hub_deploy_credentials_directory}" "Credential directory" || return 1
  error_hub_require_root_private_directory "${error_hub_probe_directory}" "Probe directory" || return 1
  error_hub_require_root_private_file "${eh_header}" "Probe credential" || return 1
  if [[ "$(stat -c '%s' "${eh_header}")" != 66 ]] ||
    ! LC_ALL=C grep -Exq 'Authorization: Bearer [A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]' "${eh_header}"; then
    printf 'Invalid probe credential.\n' >&2
    return 1
  fi
}

# Deny an anonymous response before sending a bearer, including on an upgrade
# from an older image whose health endpoint did not enforce authentication.
error_hub_probe_ready() {
  local eh_origin="$1" eh_listener="${2:-operator}" eh_curl="${3:-curl}" eh_url eh_id eh_status
  error_hub_require_private_origin "${eh_origin}" || return 1
  case "${eh_listener}" in
    operator) eh_url=http://127.0.0.1:8141; eh_id=probe-operator ;;
    worker) eh_url=http://127.0.0.1:8142; eh_id=probe-worker ;;
    tailscale) eh_url="${eh_origin}"; eh_id=probe-operator ;;
    *) return 1 ;;
  esac
  error_hub_require_probe_header "${eh_id}" || return 1
  local -a eh_args=(--disable --noproxy '*' --silent --show-error --connect-timeout 2 --max-time 5
    --header "Host: ${eh_origin#https://}")
  eh_status="$("${eh_curl}" "${eh_args[@]}" --output /dev/null --write-out '%{http_code}' "${eh_url}/health/ready")" || return 1
  [[ "${eh_status}" == 401 ]] || return 1
  eh_args+=(--header "@${error_hub_probe_directory}/${eh_id}.header")
  if [[ "${eh_listener}" == worker ]]; then
    local eh_result
    eh_result="$("${eh_curl}" "${eh_args[@]}" --write-out '\n%{http_code}' "${eh_url}/health/ready")" || return 1
    jq -es 'length == 2 and .[1] == 200 and .[0] == {"role":"worker","status":"ready"}' <<<"${eh_result}" >/dev/null
    return $?
  fi
  eh_status="$("${eh_curl}" "${eh_args[@]}" --output /dev/null --write-out '%{http_code}' "${eh_url}/health/ready")" || return 1
  [[ "${eh_status}" == 200 ]]
}

# Import the actual guard before any Compose replacement. Older runtimes can
# silently ignore ERROR_HUB_AUTH_MODE and would publish both private listeners.
error_hub_validate_auth_config() (
  local eh_image="$1" eh_origin="$2" eh_directory eh_id
  local eh_uid="${ERROR_HUB_RUNTIME_UID:-1000}" eh_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
  [[ "${ERROR_HUB_AUTH_MODE-google}" == google && "${eh_uid}" =~ ^[1-9][0-9]*$ && "${eh_gid}" =~ ^[1-9][0-9]*$ ]] || return 1
  for eh_directory in "${error_hub_service_root}/auth" "${error_hub_service_root}/sessions"; do
    if [[ -L "${error_hub_service_root}" || ! -d "${eh_directory}" || -L "${eh_directory}" \
      || "$(stat -c '%a:%u' "${eh_directory}")" != "700:${eh_uid}" ]]; then
      printf 'SentryBox auth and session directories must be runtime-owned directories with mode 0700.\n' >&2
      return 1
    fi
  done
  local eh_sessions="${error_hub_service_root}/sessions/sessions.sqlite"
  if [[ -e "${eh_sessions}" || -L "${eh_sessions}" ]] &&
    [[ ! -f "${eh_sessions}" || -L "${eh_sessions}" || "$(stat -c '%a:%u:%h' "${eh_sessions}")" != "600:${eh_uid}:1" ]]; then
    printf 'Invalid session database metadata.\n' >&2
    return 1
  fi
  for eh_id in probe-operator probe-worker monitor; do
    error_hub_require_probe_header "${eh_id}" || return 1
  done
  error_hub_check_auth_image "${eh_image}" "${eh_origin}" "${eh_uid}:${eh_gid}" \
    "${error_hub_service_root}/auth" "${error_hub_probe_directory}"
)

error_hub_check_auth_image() (
  local eh_image="$1" eh_origin="$2" eh_user="$3" eh_auth="$4" eh_probes="$5" eh_id
  # Only digests enter the isolated validator through stdin. The host headers
  # never enter the application container, environment, arguments or output.
  set -o pipefail
  for eh_id in probe-operator probe-worker monitor; do
    cut -c 23-65 "${eh_probes}/${eh_id}.header" | tr -d '\n' | sha256sum | cut -d ' ' -f1 || exit 1
  done | ERROR_HUB_PRIVATE_ORIGIN="${eh_origin}" docker run --rm --interactive \
    --user "${eh_user}" --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --label sentrybox-check=auth-config \
    --mount "type=bind,src=${eh_auth},dst=/run/sentrybox-auth,readonly" \
    --env ERROR_HUB_AUTH_MODE=google --env ERROR_HUB_PRIVATE_ORIGIN \
    --env ERROR_HUB_GOOGLE_CONFIG_FILE=/run/sentrybox-auth/google.json \
    --env ERROR_HUB_MACHINE_REGISTRY_PATH=/run/sentrybox-auth/machines.json \
    --env ERROR_HUB_SESSION_PATH=/sessions/sessions.sqlite \
    --env ERROR_HUB_DATABASE_PATH=/data/error-hub.sqlite \
    --entrypoint node "${eh_image}" --input-type=module -e '
      import { loadAuth } from "./dist/src/auth/config.js";
      import { installAuth } from "./dist/src/auth/guard.js";
      import { readMachineEntries, PROBE_IDS, digestMachineToken } from "./dist/src/auth/machines.js";
      import { lstatSync, readFileSync } from "node:fs";
      const auth = loadAuth(process.env);
      if (auth.mode !== "google" || typeof installAuth !== "function") process.exit(1);
      const registry = readMachineEntries(auth.registryPath);
      const tokenPath = "/run/sentrybox-auth/probe-operator.token";
      const file = lstatSync(tokenPath);
      if (!file.isFile() || file.uid !== process.getuid() || file.nlink !== 1 ||
          (file.mode & 0o7777) !== 0o600 || file.size !== 44) process.exit(1);
      const token = readFileSync(tokenPath, "utf8");
      if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]\n$/.test(token)) process.exit(1);
      const digests = readFileSync(0, "utf8").trimEnd().split("\n");
      if (digests.length !== 3) process.exit(1);
      digests.push(digestMachineToken(token.trimEnd()));
      const ids = [PROBE_IDS.operator, PROBE_IDS.worker, "monitor", PROBE_IDS.operator];
      if (new Set(digests).size !== ids.length || !ids.every((id, i) =>
          registry.some(entry => entry.digest === digests[i] && entry.id === id &&
            entry.client === (id === "monitor" ? "monitor" : "probe")))) process.exit(1);
    ' >/dev/null 2>&1 || {
      printf 'Image or protected credentials failed Google authentication checks. Private listeners must stay isolated.\n' >&2
      return 1
    }
)

error_hub_publish_root_private_file() {
  local eh_temporary_file="$1"
  local eh_destination_file="$2"
  local eh_description="$3"
  if [[ "${eh_destination_file%/*}" != "${error_hub_state_directory}" ]]; then
    printf '%s destination must be directly inside deployment state.\n' \
      "${eh_description}" >&2
    return 1
  fi
  error_hub_require_root_private_directory \
    "${error_hub_state_directory}" "SentryBox deployment state directory" || return $?
  if [[ ! -f "${eh_temporary_file}" || -L "${eh_temporary_file}" ]] \
    || [[ "$(stat -c '%h' "${eh_temporary_file}")" != "1" ]]; then
    printf '%s temporary file must be regular and singly linked.\n' \
      "${eh_description}" >&2
    return 1
  fi
  if [[ "$(stat -c '%u:%g' "${eh_temporary_file}")" != "0:0" ]] \
    && ! chown 0:0 "${eh_temporary_file}"; then
    rm -f -- "${eh_temporary_file}"
    return 1
  fi
  if ! chmod 0600 "${eh_temporary_file}" \
    || ! mv -f "${eh_temporary_file}" "${eh_destination_file}"; then
    rm -f -- "${eh_temporary_file}"
    return 1
  fi
  error_hub_require_root_private_file \
    "${eh_destination_file}" "${eh_description}"
}

error_hub_validate_caddy() {
  install -d -m 0700 \
    "${error_hub_caddy_validation_config}" \
    "${error_hub_caddy_validation_data}"
  XDG_CONFIG_HOME="${error_hub_caddy_validation_config}" \
    XDG_DATA_HOME="${error_hub_caddy_validation_data}" \
    caddy validate --config "${error_hub_caddy_config}"
}

error_hub_apply_caddy_fragment() {
  local eh_source_fragment="$1"
  local eh_temporary_fragment="${error_hub_caddy_fragment}.tmp.$$"
  if [[ ! -f "${eh_source_fragment}" || -L "${eh_source_fragment}" ]]; then
    printf 'Caddy route source must be a regular checked-in file: %s\n' \
      "${eh_source_fragment}" >&2
    return 1
  fi
  if ! install -m 0644 "${eh_source_fragment}" "${eh_temporary_fragment}"; then
    rm -f "${eh_temporary_fragment}"
    return 1
  fi
  if ! mv -f "${eh_temporary_fragment}" "${error_hub_caddy_fragment}"; then
    rm -f "${eh_temporary_fragment}"
    return 1
  fi
  error_hub_validate_caddy >/dev/null || return $?
  systemctl reload caddy
}

error_hub_require_runtime_environment() {
  local -a eh_lines=()
  error_hub_require_root_private_directory \
    "${error_hub_state_directory}" "SentryBox deployment state directory" || return $?
  error_hub_require_root_private_file \
    "${error_hub_runtime_environment_file}" \
    "SentryBox runtime environment" || return $?
  mapfile -t eh_lines <"${error_hub_runtime_environment_file}"
  if (( ${#eh_lines[@]} < 1 || ${#eh_lines[@]} > 2 )) \
    || [[ "${eh_lines[0]}" != "ERROR_HUB_REQUIRED_SECRET_REFERENCES=${error_hub_required_secret_references}" ]]; then
    printf 'SentryBox runtime environment must require exactly %s and at most one Grafana URL.\n' \
      "${error_hub_required_secret_references}" >&2
    return 1
  fi
  if (( ${#eh_lines[@]} == 2 )) \
    && ! error_hub_valid_grafana_environment_line "${eh_lines[1]}"; then
    printf 'SentryBox Grafana Explore URL must be credential-free HTTPS with orgId and datasource.\n' >&2
    return 1
  fi
  error_hub_require_service_credentials
}

error_hub_require_service_credentials() {
  local -a eh_lines=()
  local eh_line eh_name eh_value
  local eh_dev_count=0 eh_prod_count=0
  if [[ ! -f "${error_hub_environment_file}" || -L "${error_hub_environment_file}" ]]; then
    printf 'SentryBox service credential file must be a regular file.\n' >&2
    return 1
  fi
  if [[ "$(stat -c '%a:%h' "${error_hub_environment_file}")" != "600:1" ]]; then
    printf 'SentryBox service credential file must be mode 0600 and singly linked.\n' >&2
    return 1
  fi
  mapfile -t eh_lines <"${error_hub_environment_file}"
  if (( ${#eh_lines[@]} != 2 )); then
    printf 'SentryBox service credential file must contain exactly CODE_AGENT_HMAC_DEV and CODE_AGENT_HMAC_PROD.\n' >&2
    return 1
  fi
  for eh_line in "${eh_lines[@]}"; do
    if [[ "${eh_line}" != *=* ]]; then
      printf 'SentryBox service credential file must contain only non-empty KEY=VALUE entries.\n' >&2
      return 1
    fi
    eh_name="${eh_line%%=*}"
    eh_value="${eh_line#*=}"
    if [[ -z "${eh_value}" ]]; then
      printf 'SentryBox service credential file must contain only non-empty KEY=VALUE entries.\n' >&2
      return 1
    fi
    case "${eh_name}" in
      CODE_AGENT_HMAC_DEV) ((eh_dev_count += 1)) ;;
      CODE_AGENT_HMAC_PROD) ((eh_prod_count += 1)) ;;
      *)
        printf 'SentryBox service credential file must contain exactly CODE_AGENT_HMAC_DEV and CODE_AGENT_HMAC_PROD.\n' >&2
        return 1
        ;;
    esac
  done
  if (( eh_dev_count != 1 || eh_prod_count != 1 )); then
    printf 'SentryBox service credential file must contain exactly CODE_AGENT_HMAC_DEV and CODE_AGENT_HMAC_PROD.\n' >&2
    return 1
  fi
}

error_hub_valid_grafana_environment_line() {
  local eh_line="$1"
  local eh_port=""
  if [[ ! "${eh_line}" =~ ^ERROR_HUB_GRAFANA_EXPLORE_URL=https://[A-Za-z0-9.-]+(:([0-9]{1,5}))?/explore\?orgId=[0-9]+\&datasource=[A-Za-z0-9_-]{1,128}$ ]]; then
    return 1
  fi
  eh_port="${BASH_REMATCH[2]:-}"
  [[ -z "${eh_port}" ]] || (( 10#${eh_port} <= 65535 ))
}

error_hub_require_immutable_image() {
  local eh_candidate_image="${1:-}"
  if [[ ! "${eh_candidate_image}" =~ ^ghcr\.io/pbuchman/sentrybox@sha256:[0-9a-f]{64}$ ]]; then
    printf 'An immutable SentryBox image digest is required; tags including latest are forbidden.\n' >&2
    return 1
  fi
}

error_hub_require_sha() {
  local eh_candidate_sha="${1:-}"
  if [[ ! "${eh_candidate_sha}" =~ ^[0-9a-f]{40}$ ]]; then
    printf 'A full lowercase 40-character commit SHA is required.\n' >&2
    return 1
  fi
}

error_hub_require_private_origin() {
  local eh_candidate_origin="${1:-}"
  if [[ ! "${eh_candidate_origin}" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]]; then
    printf 'ERROR_HUB_PRIVATE_ORIGIN must be an exact HTTPS origin.\n' >&2
    return 1
  fi
}

error_hub_require_free_space() {
  local eh_disk_path="$1"
  local eh_available_kib
  eh_available_kib="$(df -Pk "${eh_disk_path}" | awk 'NR == 2 { print $4 }')"
  if [[ ! "${eh_available_kib}" =~ ^[0-9]+$ ]] \
    || (( eh_available_kib < 15 * 1024 * 1024 )); then
    printf 'At least 15 GiB of free Home Dev disk space is required.\n' >&2
    return 1
  fi
}

error_hub_canonical_main() (
  cd /
  # Ignore ambient Git config and repository metadata. Root only needs the
  # canonical public main ref, never a checkout or Git credential helper.
  if [[ -n "${error_hub_prefix}" ]]; then
    git ls-remote --exit-code https://github.com/pbuchman/sentrybox.git refs/heads/main
  else
    env -i PATH=/usr/bin:/bin HOME=/nonexistent \
      GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 \
      GIT_CEILING_DIRECTORIES=/ \
      /usr/bin/git ls-remote --exit-code https://github.com/pbuchman/sentrybox.git refs/heads/main
  fi
)

# Provision material is never mounted into a predecessor merely because
# the protected selector has changed. A halted or malformed rollout admits
# only the ordinary base service, not optional credentials.
error_hub_provision_image_admitted() (
  local eh_image="$1" eh_control="$2" eh_index="$3" eh_assets
  [[ "${eh_image}" == "${error_hub_image_repository}@${eh_index}" ]] || return 1
  [[ "$(readlink -- "${error_hub_control_root}/current")" == "releases/${eh_control}" ]] || return 1
  eh_assets="$(readlink -f -- "${error_hub_control_assets}")" || return 1
  [[ "${eh_assets}" == "${error_hub_control_root}/releases/${eh_control}/deploy/home-dev" ]] || return 1
  if ! declare -F error_hub_v9_pin_read >/dev/null; then
    [[ -f "${eh_assets}/rollout-pin.sh" && ! -L "${eh_assets}/rollout-pin.sh" ]] || return 1
    # shellcheck source=deploy/home-dev/rollout-pin.sh
    source "${eh_assets}/rollout-pin.sh" || return 1
  fi
  [[ ! -e "${error_hub_v9_hold}" && ! -L "${error_hub_v9_hold}" ]] || return 1
  error_hub_v9_pin_read || return 1
  if [[ -n "${error_hub_v9_pinned_sha}" ]]; then
    error_hub_v9_pin_expect "${eh_control}" "${eh_index}"
    return
  fi
  # The pin can be retired after the deployment has verified health and
  # committed the same exact release. No generic "enabled" promotion.
  error_hub_read_state "${error_hub_current_state}" || return 1
  [[ "${ERROR_HUB_STATE_SHA}" == "${eh_control}" && "${ERROR_HUB_STATE_IMAGE}" == "${eh_image}" ]]
)

# 0 = usable opt-in, 1 = absent opt-in, 2 = invalid optional metadata.
# No runtime secret contents are read by this host-side decision.
error_hub_provision_override() {
  local eh_flag="${error_hub_state_directory}/runtime-project-provision-enabled"
  local eh_source="${error_hub_service_root}/project-provision"
  local eh_uid="${ERROR_HUB_RUNTIME_UID:-1000}" eh_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
  local eh_image="$1" eh_line eh_control eh_index
  [[ -e "${eh_flag}" || -L "${eh_flag}" ]] || return 1
  error_hub_require_root_private_file "${eh_flag}" "Runtime project provisioning flag" 2>/dev/null || return 2
  [[ "$(stat -c '%s' "${eh_flag}")" == 124 ]] || return 2
  IFS= read -r eh_line <"${eh_flag}" || return 2
  [[ "${eh_line}" =~ ^enabled-v9\ ([a-f0-9]{40})\ (sha256:[a-f0-9]{64})$ ]] || return 2
  eh_control="${BASH_REMATCH[1]}"
  eh_index="${BASH_REMATCH[2]}"
  cmp -s -- "${eh_flag}" <(printf 'enabled-v9 %s %s\n' "${eh_control}" "${eh_index}") || return 2
  error_hub_provision_image_admitted "${eh_image}" "${eh_control}" "${eh_index}" 2>/dev/null || return 2
  [[ "${eh_uid}" =~ ^[1-9][0-9]*$ && "${eh_gid}" =~ ^[1-9][0-9]*$ ]] || return 2
  [[ -f "${eh_source}" && ! -L "${eh_source}" && ! -L "${error_hub_service_root}" ]] || return 2
  [[ "$(stat -c '%a:%u:%g:%h' "${eh_source}")" == "600:${eh_uid}:${eh_gid}:1" ]] || return 2
  [[ -f "${error_hub_control_assets}/compose.provision.yaml" && ! -L "${error_hub_control_assets}/compose.provision.yaml" ]] || return 2
}

error_hub_docker_compose() {
  local -a eh_extra=()
  local eh_source="" eh_result
  if [[ "${1:-}" == "up" ]]; then
    if error_hub_provision_override "${ERROR_HUB_IMAGE:-}"; then
      eh_source="${error_hub_service_root}/project-provision"
      eh_extra=(--file "${error_hub_control_assets}/compose.provision.yaml")
    else
      eh_result=$?
      if (( eh_result == 2 )); then
        printf 'Runtime project creation is disabled; the optional provisioning inputs are unavailable or invalid.\n' >&2
      fi
    fi
  fi
  ERROR_HUB_PROJECT_PROVISION_SOURCE_FILE="${eh_source}" \
    docker compose --env-file /dev/null --project-directory "${error_hub_control_assets}" \
    --file "${error_hub_compose_file}" "${eh_extra[@]}" "$@"
}

error_hub_require_system_node() {
  local eh_node_attributes eh_node_version
  if [[ ! -f "${error_hub_system_node}" || -L "${error_hub_system_node}" \
    || ! -x "${error_hub_system_node}" ]]; then
    printf 'SentryBox requires the root-owned system Node.js %s executable at /opt/nodejs/current/bin/node.\n' \
      "${error_hub_system_node_versions}" >&2
    return 1
  fi
  if [[ -z "${error_hub_prefix}" ]]; then
    local eh_node_directory
    eh_node_directory="$(dirname "$(realpath -e "${error_hub_system_node}")")" || return $?
    if [[ ! "${eh_node_directory}" =~ ^/opt/nodejs/node-v22[.]23[.][23]-linux-x64/bin$ ]] \
      || [[ "$(stat -c '%u:%g' /opt/nodejs/current)" != 0:0 ]]; then
      printf 'The system Node.js selector must refer to a protected pinned release.\n' >&2
      return 1
    fi
    while [[ "${eh_node_directory}" != / ]]; do
      if [[ "$(stat -c '%a:%u:%g' "${eh_node_directory}")" != 755:0:0 ]]; then
        printf 'System Node.js release directories must be root-owned with mode 0755.\n' >&2
        return 1
      fi
      eh_node_directory="$(dirname "${eh_node_directory}")"
    done
  fi
  eh_node_attributes="$(stat -c '%a:%u:%g:%h' "${error_hub_system_node}")" \
    || return $?
  if [[ "${eh_node_attributes}" != "755:0:0:1" ]]; then
    printf 'SentryBox requires the root-owned system Node.js %s executable at /opt/nodejs/current/bin/node.\n' \
      "${error_hub_system_node_versions}" >&2
    return 1
  fi
  eh_node_version="$("${error_hub_system_node}" --version 2>/dev/null)" \
    || return $?
  if [[ "${eh_node_version}" != v22.23.2 && "${eh_node_version}" != v22.23.3 ]]; then
    printf 'SentryBox requires the root-owned system Node.js %s executable at /opt/nodejs/current/bin/node.\n' \
      "${error_hub_system_node_versions}" >&2
    return 1
  fi
}

# The optional generation in current.env commits the runtime, rollback release
# and its SQLite checkpoint with one atomic pointer replacement. Older control
# releases used two fixed files.
error_hub_select_generation() {
  local generation="$1"
  if [[ -z "${generation}" ]]; then
    ERROR_HUB_CHECKPOINT_DIRECTORY="${error_hub_backup_directory}"
    ERROR_HUB_CHECKPOINT_PREVIOUS="${error_hub_previous_state}"
  elif [[ "${generation}" =~ ^release\.[A-Za-z0-9]{12}$ ]]; then
    ERROR_HUB_CHECKPOINT_DIRECTORY="${error_hub_backup_directory}/${generation}"
    error_hub_require_root_private_directory \
      "${ERROR_HUB_CHECKPOINT_DIRECTORY}" "Release checkpoint directory" || return 1
    ERROR_HUB_CHECKPOINT_PREVIOUS="${ERROR_HUB_CHECKPOINT_DIRECTORY}/previous.env"
  else
    printf 'Invalid deployment checkpoint generation.\n' >&2
    return 1
  fi
  ERROR_HUB_CHECKPOINT_FILE="${ERROR_HUB_CHECKPOINT_DIRECTORY}/predeploy.sqlite"
}

# Select the digest that created the checkpoint for scheduled scrubs and tests.
error_hub_active_checkpoint() {
  error_hub_read_state "${error_hub_current_state}" || return 1
  error_hub_select_generation "${ERROR_HUB_STATE_GENERATION}" || return 1
  if [[ -e "${ERROR_HUB_CHECKPOINT_PREVIOUS}" || -L "${ERROR_HUB_CHECKPOINT_PREVIOUS}" ]]; then
    error_hub_read_state "${ERROR_HUB_CHECKPOINT_PREVIOUS}" || return 1
  elif [[ -n "${ERROR_HUB_STATE_GENERATION}" ]]; then
    error_hub_require_root_private_file "${ERROR_HUB_CHECKPOINT_DIRECTORY}/initial-release" \
      "Initial release marker" || return 1
  fi
}

# Identifies this sealed inode, including in-place changes or inode reuse. A
# scrub publishes a fresh inode. Checking metadata costs the monitor no DB I/O.
error_hub_checkpoint_identity() {
  error_hub_require_root_private_file "$1" "SentryBox checkpoint" || return 1
  /usr/bin/python3 -I -c '
import os, sys
s = os.stat(sys.argv[1], follow_symlinks=False)
print(f"{s.st_dev}.{s.st_ino}.{s.st_ctime_ns}")
' "$1"
}

error_hub_write_restore_record() {
  local destination="$1" status="$2" identity="$3" temporary
  temporary="$(mktemp "${destination}.tmp.XXXXXX")" || return 1
  printf '%s %s %s\n' "${status}" "$(date +%s)" "${identity}" >"${temporary}" || return 1
  error_hub_publish_root_private_file "${temporary}" "${destination}" "Restore test record"
}

error_hub_read_state() {
  local eh_requested_state_file="$1"
  local eh_state_line eh_state_key eh_state_value
  local eh_state_image="" eh_state_origin="" eh_state_sha="" eh_generation=""
  error_hub_require_root_private_directory \
    "${error_hub_state_directory}" "SentryBox deployment state directory" || return $?
  error_hub_require_root_private_file \
    "${eh_requested_state_file}" "Deployment state" || return $?
  while IFS= read -r eh_state_line || [[ -n "${eh_state_line}" ]]; do
    [[ "${eh_state_line}" == *=* ]] || {
      printf 'Deployment state contains a malformed line.\n' >&2
      return 1
    }
    eh_state_key="${eh_state_line%%=*}"
    eh_state_value="${eh_state_line#*=}"
    case "${eh_state_key}" in
      ERROR_HUB_IMAGE)
        [[ -z "${eh_state_image}" ]] || return 1
        eh_state_image="${eh_state_value}"
        ;;
      ERROR_HUB_PRIVATE_ORIGIN)
        [[ -z "${eh_state_origin}" ]] || return 1
        eh_state_origin="${eh_state_value}"
        ;;
      ERROR_HUB_ROLLBACK_GENERATION)
        [[ -z "${eh_generation}" && "${eh_state_value}" =~ ^release\.[A-Za-z0-9]{12}$ ]] || return 1
        eh_generation="${eh_state_value}"
        ;;
      ERROR_HUB_DEPLOYED_SHA)
        [[ -z "${eh_state_sha}" ]] || return 1
        eh_state_sha="${eh_state_value}"
        ;;
      *)
        printf 'Deployment state contains an unsupported key.\n' >&2
        return 1
        ;;
    esac
  done <"${eh_requested_state_file}"
  error_hub_require_immutable_image "${eh_state_image}" || return 1
  error_hub_require_private_origin "${eh_state_origin}" || return 1
  error_hub_require_sha "${eh_state_sha}" || return 1
  ERROR_HUB_STATE_GENERATION="${eh_generation}"
  ERROR_HUB_STATE_IMAGE="${eh_state_image}"
  ERROR_HUB_STATE_PRIVATE_ORIGIN="${eh_state_origin}"
  ERROR_HUB_STATE_SHA="${eh_state_sha}"
}

error_hub_write_state() {
  local eh_requested_state_file="$1"
  local eh_requested_image="$2"
  local eh_requested_origin="$3"
  local eh_requested_sha="$4"
  local eh_generation="${5:-}"
  [[ -z "${eh_generation}" || "${eh_generation}" =~ ^release\.[A-Za-z0-9]{12}$ ]] || return 1
  local eh_state_temporary
  error_hub_require_immutable_image "${eh_requested_image}"
  error_hub_require_private_origin "${eh_requested_origin}"
  error_hub_require_sha "${eh_requested_sha}"
  error_hub_require_root_private_directory \
    "${error_hub_state_directory}" "SentryBox deployment state directory" || return $?
  umask 077
  eh_state_temporary="$(mktemp "${eh_requested_state_file}.tmp.XXXXXX")"
  if ! {
    printf 'ERROR_HUB_IMAGE=%s\n' "${eh_requested_image}"
    printf 'ERROR_HUB_PRIVATE_ORIGIN=%s\n' "${eh_requested_origin}"
    printf 'ERROR_HUB_DEPLOYED_SHA=%s\n' "${eh_requested_sha}"
    if [[ -n "${eh_generation}" ]]; then
      printf 'ERROR_HUB_ROLLBACK_GENERATION=%s\n' "${eh_generation}"
    fi
  } >"${eh_state_temporary}"; then
    rm -f "${eh_state_temporary}"
    return 1
  fi
  error_hub_publish_root_private_file \
    "${eh_state_temporary}" "${eh_requested_state_file}" "Deployment state"
}

error_hub_prepare_compose_up() {
  local eh_compose_image="$1" eh_compose_origin="$2"
  error_hub_require_immutable_image "${eh_compose_image}" || return $?
  error_hub_require_private_origin "${eh_compose_origin}" || return $?
  error_hub_require_runtime_environment || return $?
  error_hub_validate_project_config "${eh_compose_image}" || return $?
  error_hub_validate_auth_config "${eh_compose_image}" "${eh_compose_origin}" || return 1
  if [[ "${3:-}" == "remount" ]] &&
    [[ -e "${error_hub_database}" || -L "${error_hub_database}" ]]; then
    error_hub_validate_database_profile "${eh_compose_image}" "${error_hub_project_profile}" reload-integrity || return $?
  fi
}

error_hub_compose_up_prepared() {
  local eh_compose_image="$1" eh_compose_origin="$2"
  local -a eh_remount=()
  if [[ "${3:-}" == "remount" ]]; then
    eh_remount=(--force-recreate sentrybox)
  fi
  ERROR_HUB_IMAGE="${eh_compose_image}" \
    ERROR_HUB_PRIVATE_ORIGIN="${eh_compose_origin}" \
    ERROR_HUB_PROJECT_CONFIG_FILE="${error_hub_project_config}" \
    error_hub_docker_compose \
      up -d --wait --remove-orphans "${eh_remount[@]}"
}

error_hub_compose_up() {
  error_hub_prepare_compose_up "$@" || return $?
  error_hub_compose_up_prepared "$@"
}

error_hub_synthetic_database_operation() {
  local eh_synthetic_image="$1"
  local eh_synthetic_command="$2"
  local eh_synthetic_context="$3"
  local eh_synthetic_uid="${ERROR_HUB_RUNTIME_UID:-1000}"
  local eh_synthetic_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
  error_hub_require_immutable_image "${eh_synthetic_image}"
  if [[ ! "${eh_synthetic_uid}" =~ ^[1-9][0-9]*$ \
    || ! "${eh_synthetic_gid}" =~ ^[1-9][0-9]*$ ]]; then
    printf 'Synthetic database checks require a numeric non-root runtime UID and GID.\n' >&2
    return 1
  fi
  docker run --rm --interactive \
    --user "${eh_synthetic_uid}:${eh_synthetic_gid}" \
    --read-only \
    --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --tmpfs /tmp:size=16m,mode=1777 \
    --label "sentrybox-check=${eh_synthetic_command}" \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
    --entrypoint node \
    "${eh_synthetic_image}" \
    --input-type=module - "${eh_synthetic_command}" "${eh_synthetic_context}" \
    <"${error_hub_database_operations}"
}

error_hub_recover_synthetic_public_check() (
  set -euo pipefail
  local eh_synthetic_image="$1"
  local eh_candidate eh_candidate_basename
  local -a eh_contexts=()
  error_hub_require_immutable_image "${eh_synthetic_image}"
  shopt -s nullglob
  for eh_candidate in \
    "${error_hub_data_directory}"/synthetic-public-check.*.json; do
    eh_candidate_basename="${eh_candidate##*/}"
    if [[ "${eh_candidate_basename}" =~ ^synthetic-public-check\.[0-9]+\.json$ ]]; then
      eh_contexts+=("${eh_candidate}")
    fi
  done
  if (( ${#eh_contexts[@]} > 1 )); then
    printf 'More than one pending synthetic public check requires manual recovery.\n' >&2
    exit 1
  fi
  if (( ${#eh_contexts[@]} == 0 )); then
    exit 0
  fi
  eh_candidate="${eh_contexts[0]}"
  if [[ ! -f "${eh_candidate}" || -L "${eh_candidate}" ]]; then
    printf 'Synthetic public check recovery requires a regular context file.\n' >&2
    exit 1
  fi
  eh_candidate_basename="${eh_candidate##*/}"
  error_hub_synthetic_database_operation \
    "${eh_synthetic_image}" synthetic-cleanup "/data/${eh_candidate_basename}" \
    >/dev/null || exit $?
  if [[ -e "${eh_candidate}" ]]; then
    printf 'Synthetic public check cleanup did not remove its context.\n' >&2
    exit 1
  fi
)

error_hub_require_response_header() {
  local eh_header_file="$1"
  local eh_header_name="$2"
  local eh_header_value="$3"
  tr -d '\r' <"${eh_header_file}" \
    | grep -Fxi -- "${eh_header_name}: ${eh_header_value}" >/dev/null
}

error_hub_run_synthetic_public_check() (
  set -euo pipefail
  local eh_synthetic_image="$1"
  local eh_route="${2:-loopback}"
  local eh_context_basename="synthetic-public-check.${BASHPID}.json"
  local eh_container_context="/data/${eh_context_basename}"
  local eh_host_context="${error_hub_data_directory}/${eh_context_basename}"
  local eh_options_headers="${error_hub_state_directory}/${eh_context_basename}.options.headers"
  local eh_post_headers="${error_hub_state_directory}/${eh_context_basename}.post.headers"
  local eh_post_response="${error_hub_state_directory}/${eh_context_basename}.response.json"
  case "${eh_route}" in
    loopback|public) ;;
    *)
      printf 'Synthetic public check route is invalid.\n' >&2
      exit 1
      ;;
  esac

  # shellcheck disable=SC2317,SC2329 # Invoked indirectly by the EXIT trap below.
  cleanup_synthetic_public_check() {
    local eh_exit_status=$?
    local eh_cleanup_status=0
    trap - EXIT INT TERM
    set +e
    if [[ -e "${eh_host_context}" ]]; then
      if [[ -f "${eh_host_context}" && ! -L "${eh_host_context}" ]]; then
        error_hub_synthetic_database_operation \
          "${eh_synthetic_image}" synthetic-cleanup "${eh_container_context}" \
          >/dev/null || eh_cleanup_status=$?
        if (( eh_cleanup_status == 0 )) && [[ -e "${eh_host_context}" ]]; then
          eh_cleanup_status=1
        fi
      else
        eh_cleanup_status=1
      fi
    fi
    rm -f "${eh_options_headers}" "${eh_post_headers}" "${eh_post_response}"
    if (( eh_exit_status == 0 && eh_cleanup_status != 0 )); then
      eh_exit_status="${eh_cleanup_status}"
    fi
    exit "${eh_exit_status}"
  }
  trap cleanup_synthetic_public_check EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  local eh_context_json eh_project_id eh_public_key eh_dsn eh_event_id
  local eh_envelope eh_endpoint eh_options_status eh_post_status
  eh_context_json="$(
    error_hub_synthetic_database_operation \
      "${eh_synthetic_image}" synthetic-prepare "${eh_container_context}"
  )" || exit $?
  [[ -f "${eh_host_context}" && ! -L "${eh_host_context}" ]] || exit 1
  eh_project_id="$(jq --raw-output '.projectId' <<<"${eh_context_json}")" || exit $?
  eh_public_key="$(jq --raw-output '.publicKey' <<<"${eh_context_json}")" || exit $?
  eh_dsn="$(jq --raw-output '.dsn' <<<"${eh_context_json}")" || exit $?
  eh_event_id="$(jq --raw-output '.eventId' <<<"${eh_context_json}")" || exit $?
  eh_envelope="$(jq --raw-output '.envelope' <<<"${eh_context_json}")" || exit $?
  [[ "${eh_project_id}" =~ ^[1-9][0-9]*$ ]] || exit 1
  [[ "${eh_public_key}" =~ ^[0-9a-f]{64}$ ]] || exit 1
  [[ "${eh_event_id}" =~ ^[0-9a-f]{32}$ ]] || exit 1
  [[ "${eh_dsn}" == "https://${eh_public_key}@errors.intexuraos.cloud/${eh_project_id}" ]] || exit 1
  local eh_origin='https://deployment-health.invalid'
  if [[ "${eh_route}" == "public" ]]; then
    eh_endpoint="https://errors.intexuraos.cloud/api/${eh_project_id}/envelope/?sentry_version=7&sentry_key=${eh_public_key}&sentry_client=sentry.javascript.node%2F8.55.0"
  else
    eh_endpoint="http://127.0.0.1:8140/api/${eh_project_id}/envelope/?sentry_version=7&sentry_key=${eh_public_key}&sentry_client=sentry.javascript.node%2F8.55.0"
  fi

  eh_options_status="$(
    curl --fail --silent --show-error --connect-timeout 2 --max-time 10 \
      --request OPTIONS \
      --header 'Host: errors.intexuraos.cloud' \
      --header "Origin: ${eh_origin}" \
      --header 'Access-Control-Request-Method: POST' \
      --header 'Access-Control-Request-Headers: content-type,x-sentry-auth' \
      --dump-header "${eh_options_headers}" \
      --output /dev/null \
      --write-out '%{http_code}' \
      "${eh_endpoint}"
  )" || exit $?
  [[ "${eh_options_status}" == "204" ]] || exit 1
  error_hub_require_response_header \
    "${eh_options_headers}" access-control-allow-origin "${eh_origin}" || exit $?
  error_hub_require_response_header \
    "${eh_options_headers}" access-control-allow-methods 'POST, OPTIONS' || exit $?
  error_hub_require_response_header \
    "${eh_options_headers}" access-control-allow-headers \
    'Content-Type, Content-Encoding, X-Sentry-Auth' || exit $?

  eh_post_status="$(
    printf '%s' "${eh_envelope}" \
      | curl --fail --silent --show-error --connect-timeout 2 --max-time 10 \
        --request POST \
        --header 'Host: errors.intexuraos.cloud' \
        --header "Origin: ${eh_origin}" \
        --header 'Content-Type: application/x-sentry-envelope' \
        --header "X-Sentry-Auth: Sentry sentry_version=7, sentry_client=sentry.javascript.node%2F8.55.0, sentry_key=${eh_public_key}" \
        --data-binary @- \
        --dump-header "${eh_post_headers}" \
        --output "${eh_post_response}" \
        --write-out '%{http_code}' \
        "${eh_endpoint}"
  )" || exit $?
  [[ "${eh_post_status}" == "200" ]] || exit 1
  error_hub_require_response_header \
    "${eh_post_headers}" access-control-allow-origin "${eh_origin}" || exit $?
  jq --exit-status --arg event_id "${eh_event_id}" \
    'type == "object" and keys == ["id"] and .id == $event_id' \
    "${eh_post_response}" >/dev/null || exit $?
  error_hub_synthetic_database_operation \
    "${eh_synthetic_image}" synthetic-verify "${eh_container_context}" \
    >/dev/null || exit $?
)

error_hub_health_checks() {
  local eh_health_origin="$1"
  local eh_health_image="$2"
  error_hub_require_private_origin "${eh_health_origin}"
  error_hub_require_immutable_image "${eh_health_image}"
  error_hub_probe_ready "${eh_health_origin}" operator || return 1
  error_hub_probe_ready "${eh_health_origin}" worker || return 1
  curl --fail --silent --show-error --connect-timeout 2 --max-time 5 \
    https://errors.intexuraos.cloud/health/live >/dev/null || return $?
  error_hub_run_synthetic_public_check "${eh_health_image}" loopback
}
