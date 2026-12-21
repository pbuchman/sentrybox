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
intake_only=0
stop_intake=0
if (( $# == 6 )) && [[ "$1" == "--automatic" ]]; then
  automatic_rollback=1
elif (( $# == 1 )) && [[ "$1" == "--intake-only" ]]; then
  intake_only=1
elif (( $# == 1 )) && [[ "$1" == "--stop-intake" ]]; then
  intake_only=1
  stop_intake=1
elif (( $# != 0 )); then
  printf 'Usage: rollback.sh [--intake-only | --stop-intake | --automatic STAGED_GENERATION IMAGE ORIGIN PAUSED_DIGEST TRANSITION].\n' >&2
  exit 2
fi
readonly automatic_rollback intake_only stop_intake

error_hub_require_root_private_directory \
  "${error_hub_state_directory}" "SentryBox deployment state directory"
if (( automatic_rollback == 0 )); then
  umask 077
  exec 9>"${error_hub_lock_file}"
  if ! flock -n 9; then
    printf 'SentryBox deployment or maintenance owns the runtime lock.\n' >&2
    exit 1
  fi
elif ! error_hub_require_inherited_deploy_lock; then
  printf 'Automatic rollback requires the active deploy lock.\n' >&2
  exit 1
fi

error_hub_read_state "${error_hub_current_state}"
readonly current_image="${ERROR_HUB_STATE_IMAGE}"
readonly current_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
readonly current_sha="${ERROR_HUB_STATE_SHA}"
readonly current_generation="${ERROR_HUB_STATE_GENERATION}"
if (( intake_only )); then
  # Only after a failed switch: current.env still names the last committed
  # image. Never select an older generation or replace a running instance.
  error_hub_require_root_private_file "${error_hub_routing_pending}" "Pending deployment recovery"
  error_hub_require_runtime_environment
  running="$(ERROR_HUB_IMAGE="${current_image}" ERROR_HUB_PRIVATE_ORIGIN="${current_origin}" \
    error_hub_docker_compose ps -q sentrybox)"
  if [[ -n "${running}" || ! -s "${error_hub_database}" || -L "${error_hub_data_directory}" ]]; then
    printf 'Intake recovery requires stopped Compose and intact live data.\n' >&2
    exit 1
  fi
  readonly backup_file=""
else
  error_hub_select_generation "${2:-${current_generation}}"
  readonly backup_file="${ERROR_HUB_CHECKPOINT_FILE}"
  error_hub_read_state "${ERROR_HUB_CHECKPOINT_PREVIOUS}"
fi
readonly previous_image="${ERROR_HUB_STATE_IMAGE}"
readonly previous_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
readonly previous_sha="${ERROR_HUB_STATE_SHA}"
if (( automatic_rollback == 1 )) && [[ "$3" != "${previous_image}" || "$4" != "${previous_origin}" ||
    "${previous_image}" != "${current_image}" || "${previous_origin}" != "${current_origin}" ||
    "${previous_sha}" != "${current_sha}" ]]; then
  printf 'Automatic rollback target does not match the previously committed payload.\n' >&2
  exit 1
fi

if ! error_hub_validate_project_config "${previous_image}"; then
  printf 'Previous image cannot validate the selected project profile. Live data was preserved.\n' >&2
  exit 1
fi
# Never pause or replace a working runtime with a pre-auth release.
if (( ! intake_only )); then
  error_hub_validate_auth_config "${previous_image}" "${previous_origin}"
fi
readonly rollback_profile="${error_hub_project_profile}"

runtime_changed=0
rollback_committed=0
state_write_started=0

cleanup() {
  local exit_status=$?
  local runtime_restore_status=0
  local state_restore_status=0
  trap - EXIT INT TERM
  set +e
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
    printf 'Rollback requires a compatible runtime or reviewed forward recovery. Live data was preserved.\n' >&2
    exit 1
    ;;
  *)
    printf 'Rollback database verdict was missing or invalid. Live data was preserved.\n' >&2
    exit 1
    ;;
esac

if (( intake_only )); then
  # A newer or older schema would require a separately reviewed repair.
  # Never use this command to start a Google-capable release without auth.
  docker run --rm --pull never --network none --read-only --cap-drop ALL \
    --label sentrybox-check=intake-recovery-schema --security-opt no-new-privileges:true \
    --user "${runtime_uid}:${runtime_gid}" --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
    --entrypoint node "${current_image}" --input-type=module -e '
      import { existsSync } from "node:fs";
      import Database from "better-sqlite3";
      import { CURRENT_MIGRATION_VERSION } from "./dist/src/storage/migrate.js";
      if (existsSync("dist/src/auth")) process.exit(1);
      const db = new Database("/data/error-hub.sqlite", { readonly: true, fileMustExist: true });
      const { version } = db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get();
      db.close();
      if (version !== CURRENT_MIGRATION_VERSION) process.exit(1);
    ' >/dev/null 2>&1 || { printf 'Intake-only recovery requires a matching pre-auth runtime and schema.\n' >&2; exit 1; }

  if (( stop_intake )); then
    # A normal deployment cannot adopt an existing provisioning pause. Its
    # recovery needs a separately approved transition with the grant mounted.
    if ! provision_state="$(error_hub_provision_state "${current_image}")" ||
      [[ "${provision_state}" != absent ]]; then
      printf 'Keep isolated intake running. Provisioning requires separately reviewed forward recovery.\n' >&2
      exit 1
    fi
    recovery="$(docker inspect --type container \
      --format '{{.Id}} {{.Config.Image}} {{.State.Status}} {{index .Config.Labels "sentrybox-recovery"}}' sentrybox-intake-recovery)"
    recovery_id="${recovery%% *}"
    if [[ ! "${recovery_id}" =~ ^[0-9a-f]{64}$ ||
      "${recovery}" != "${recovery_id} ${current_image} running intake-only" ]]; then
      printf 'Cannot verify the isolated intake container. No service stopped.\n' >&2
      exit 1
    fi
    error_hub_apply_caddy_fragment "${error_hub_caddy_maintenance_source}"
    docker stop --time 30 "${recovery_id}" >/dev/null
    printf 'Isolated intake stopped. Maintenance routing remains until verified deployment.\n'
    exit 0
  fi

  # The legacy private socket is confined to the container's own loopback.
  # No worker listener, private port publication, provisioning or login state.
  recovery_id="$(ERROR_HUB_PRIVATE_ORIGIN="${current_origin}" docker run --detach --rm --pull never \
    --name sentrybox-intake-recovery --label sentrybox-recovery=intake-only --init --read-only --tmpfs /tmp:size=64m,mode=1777 \
    --cap-drop ALL --security-opt no-new-privileges:true --pids-limit 128 --memory 512m \
    --user "${runtime_uid}:${runtime_gid}" --publish 127.0.0.1:8140:8080 \
    --mount "type=bind,src=${error_hub_data_directory},dst=/data" \
    --mount "type=bind,src=${error_hub_environment_file},dst=/run/secrets/sentrybox-env,readonly" \
    --env-file "${error_hub_runtime_environment_file}" --env ERROR_HUB_PRIVATE_ORIGIN \
    --env ERROR_HUB_DATABASE_PATH=/data/error-hub.sqlite --env ERROR_HUB_ENV_FILE=/run/secrets/sentrybox-env \
    --env ERROR_HUB_PUBLIC_HOST=0.0.0.0 --env ERROR_HUB_PUBLIC_PORT=8080 \
    --env ERROR_HUB_PUBLIC_INGEST_HOSTS=errors.intexuraos.cloud \
    --env ERROR_HUB_PRIVATE_HOST=127.0.0.1 --env ERROR_HUB_PRIVATE_PORT=8081 \
    --env ERROR_HUB_WORKER_HOST=127.0.0.1 --env ERROR_HUB_AUTH_MODE=google "${current_image}")"
  [[ "${recovery_id}" =~ ^[0-9a-f]{64}$ ]]
  trap 'docker stop --time 30 "${recovery_id}" >/dev/null || true' EXIT
  for attempt in {1..20}; do
    if curl --disable --noproxy '*' --silent --fail --max-time 2 http://127.0.0.1:8140/health/live >/dev/null; then break; fi
    if (( attempt == 20 )); then exit 1; fi
    sleep 1
  done
  docker exec "${recovery_id}" node -e '
    const fs = require("node:fs");
    const listeners = ["/proc/net/tcp", "/proc/net/tcp6"].filter(f => fs.existsSync(f))
      .flatMap(f => fs.readFileSync(f, "utf8").trim().split("\n").slice(1))
      .map(row => row.trim().split(/\s+/)).filter(row => row[3] === "0A").map(row => row[1]);
    if (listeners.length !== 2 || !listeners.includes("00000000:1F90") ||
        !listeners.includes("0100007F:1F91")) process.exit(1);
  '
  error_hub_run_synthetic_public_check "${current_image}" loopback
  error_hub_apply_caddy_fragment "${error_hub_caddy_normal_source}"
  trap - EXIT
  printf 'Isolated intake is running. Keep private routes closed and verify external SDK delivery.\n'
  exit 0
fi

if (( automatic_rollback == 1 )); then
  if ! error_hub_adopt_project_provision_pause "${current_image}" "$5" "$6"; then
    printf 'Automatic rollback cannot use an unrelated or unverified deployment pause.\n' >&2
    exit 1
  fi
else
  error_hub_pause_project_provision "${current_image}"
fi
provision_manifest="$(sha256sum -- "${error_hub_project_config}")"
if (( automatic_rollback == 1 )) && [[ -n "${error_hub_provision_transition}" &&
    "${provision_manifest%% *}" != "${error_hub_provision_previous}" ]]; then
  printf 'Automatic rollback project manifest does not match the previous deployment.\n' >&2
  exit 1
fi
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
error_hub_verify_and_reopen_project_provision "${previous_image}" "${previous_origin}" "${provision_manifest%% *}"

printf 'SentryBox rolled back to %s.\n' "${previous_sha}"
