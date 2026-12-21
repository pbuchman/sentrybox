#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly script_directory
# shellcheck source=deploy/home-dev/common.sh
source "${script_directory}/common.sh"
# shellcheck source=deploy/home-dev/rollout-pin.sh
source "${script_directory}/rollout-pin.sh"
readonly database_operations="${script_directory}/database-operations.mjs"

for executable in caddy chmod curl df docker find flock git jq mktemp systemctl; do
  error_hub_require_command "${executable}"
done

umask 077
mkdir -p "$(dirname "${error_hub_lock_file}")" "${error_hub_state_directory}"
error_hub_require_root_private_directory \
  "${error_hub_state_directory}" "SentryBox deployment state directory"
exec 9>"${error_hub_lock_file}"
if ! flock -n 9; then
  printf 'A SentryBox deployment is already in progress.\n' >&2
  exit 1
fi

# systemd runs this after every exit, including forced termination. The marker
# survives a killed deploy and also guards the temporary public health check.
if [[ "${1:-}" == --reconcile-route ]]; then
  if [[ -e "${error_hub_routing_pending}" ]]; then
    error_hub_apply_caddy_fragment "${error_hub_caddy_maintenance_source}"
  fi
  exit 0
fi

if [[ -e "${error_hub_v9_hold}" || -L "${error_hub_v9_hold}" ]]; then
  printf 'SentryBox release intake is held.\n' >&2
  exit 1
fi
error_hub_v9_pin_read || {
  printf 'SentryBox approved rollout pin is invalid.\n' >&2
  exit 1
}

claimed_request="${error_hub_state_directory}/deploy-request.processing.$$"
maintenance_active=0
migration_probe_directory=""
migration_probe=""
migration_probe_cleanup_armed=0
deployment_committed=0
generation_directory=""
runtime_changed=0
had_previous=0
previous_image=""
private_origin=""
rollback_reconciled=0

restore_normal_caddy() {
  error_hub_apply_caddy_fragment "${error_hub_caddy_normal_source}"
}

cleanup() {
  local exit_status=$?
  local candidate_stop_status=0
  local runtime_restore_status=0
  local route_status=0
  trap - EXIT INT TERM
  set +e
  rm -f "${claimed_request}"
  if (( migration_probe_cleanup_armed == 1 )); then
    if ! rm -rf -- "${migration_probe_directory}" \
      || [[ -e "${migration_probe_directory}" \
        || -L "${migration_probe_directory}" ]]; then
      printf 'Migration-probe temporary-tree cleanup failed: %s\n' \
        "${migration_probe_directory}" >&2
      if (( exit_status == 0 )); then
        exit_status=1
      fi
    fi
  fi
  if [[ -n "${generation_directory}" ]] && error_hub_read_state "${error_hub_current_state}" 2>/dev/null \
    && [[ "${ERROR_HUB_STATE_GENERATION}" == "${generation_directory##*/}" ]]; then
    # current.env may already have been renamed when a signal arrived.
    deployment_committed=1
    maintenance_active=0
    rm -f -- "${error_hub_routing_pending}"
  fi
  if (( runtime_changed == 1 && deployment_committed == 0 )); then
    error_hub_apply_caddy_fragment "${error_hub_caddy_maintenance_source}" || route_status=$?
    if (( had_previous == 1 )); then
      for _ in 1 2; do
        if "${script_directory}/rollback.sh" --automatic "${generation}" \
          "${previous_image}" "${private_origin}" \
          "${error_hub_provision_previous:-}" "${error_hub_provision_transition:-}"; then
          rollback_reconciled=1
          runtime_restore_status=0
          break
        else
          runtime_restore_status=$?
        fi
      done
      if (( rollback_reconciled == 0 )); then
        ERROR_HUB_IMAGE="${resolved_image:-}" \
          ERROR_HUB_PRIVATE_ORIGIN="${private_origin:-}" \
          error_hub_docker_compose \
            stop --timeout 30 sentrybox >/dev/null || candidate_stop_status=$?
        # The prior committed state remains untouched. Keep maintenance routing
        # active because runtime health could not be reconciled.
        maintenance_active=0
        if (( candidate_stop_status != 0 )); then
          printf 'Automatic rollback reconciliation failed and candidate shutdown could not be verified; maintenance routing was retained and immediate operator intervention is required.\n' \
            >&2
          runtime_restore_status="${candidate_stop_status}"
        else
          printf '%s\n' \
            'Automatic rollback reconciliation failed; the failed candidate was stopped and maintenance routing was retained.' \
            >&2
        fi
      fi
    else
      maintenance_active=0
      ERROR_HUB_IMAGE="${resolved_image:-}" \
        ERROR_HUB_PRIVATE_ORIGIN="${private_origin:-}" \
        error_hub_docker_compose \
          stop --timeout 30 sentrybox >/dev/null || runtime_restore_status=$?
    fi
    if (( exit_status == 0 && runtime_restore_status != 0 )); then
      exit_status="${runtime_restore_status}"
    fi
  fi
  if (( maintenance_active == 1 )); then
    if (( rollback_reconciled == 1 )) || [[ ! -e "${error_hub_routing_pending}" ]]; then
      if restore_normal_caddy; then
        rm -f -- "${error_hub_routing_pending}"
      else
        route_status=$?
      fi
    fi
  fi
  if (( route_status != 0 && exit_status == 0 )); then exit_status="${route_status}"; fi
  if [[ -n "${generation_directory}" ]] && (( deployment_committed == 0 )); then
    if (( runtime_changed == 1 )) && [[ -f "${generation_directory}/predeploy.sqlite" ]]; then
      # Retain the latest attempted checkpoint for operator recovery without
      # replacing the committed rollback target.
      rm -rf -- "${error_hub_backup_directory}/failed-release"
      mv -- "${generation_directory}" "${error_hub_backup_directory}/failed-release"
    else
      rm -rf -- "${generation_directory}"
    fi
  fi
  exit "${exit_status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ ! -e "${error_hub_request_file}" ]]; then
  printf 'A deployment request is required.\n' >&2
  exit 1
fi
mv "${error_hub_request_file}" "${claimed_request}"
readonly claimed_request
if [[ ! -f "${claimed_request}" || -L "${claimed_request}" ]]; then
  printf 'A regular deployment request is required.\n' >&2
  exit 1
fi
request_size="$(stat -c '%s' "${claimed_request}")"
request_mode="$(stat -c '%a' "${claimed_request}")"
request_owner="$(stat -c '%u' "${claimed_request}")"
request_links="$(stat -c '%h' "${claimed_request}")"
if (( request_size < 1 || request_size > 4096 )) \
  || [[ "${request_mode}" != "600" || "${request_owner}" != "0" || "${request_links}" != "1" ]]; then
  printf 'Deployment request ownership, mode, link count, or size is invalid.\n' >&2
  exit 1
fi

request_sha="$(
  jq --exit-status --raw-output '
    if type == "object"
      and keys == ["headSha", "repository", "version", "workflow"]
      and .version == 1
      and .repository == "pbuchman/sentrybox"
      and .workflow == "Release SentryBox Image"
      and (.headSha | type == "string" and test("^[0-9a-f]{40}$"))
    then .headSha
    else error("deployment request identity is invalid")
    end
  ' "${claimed_request}"
)"
readonly request_sha
error_hub_require_sha "${request_sha}"
error_hub_v9_pin_expect "${request_sha}"
error_hub_require_free_space "${error_hub_service_root}"

remote_main="$(error_hub_canonical_main)"
if [[ "${remote_main}" != "${request_sha}"$'\trefs/heads/main' ]]; then
  printf 'Verified workflow SHA is not the current canonical main commit.\n' >&2
  exit 1
fi

readonly release_tag="${error_hub_image_repository}:sha-${request_sha}"
approved_digest="$("${script_directory}/approved-release.sh" "${request_sha}")"
readonly approved_digest
error_hub_v9_pin_expect "${request_sha}" "${approved_digest}"
# The pull response identifies the exact registry manifest selected by the tag.
# An image may have other RepoDigests from older tags with the same config.
pull_result="$(docker pull "${release_tag}")"
tag_digest="$(sed -n 's/^Digest: //p' <<< "${pull_result}")"
if [[ "${tag_digest}" != "${approved_digest}" ]]; then
  printf 'Commit tag differs from the approved release digest.\n' >&2
  exit 1
fi
resolved_image="${error_hub_image_repository}@${approved_digest}"
readonly resolved_image
error_hub_require_immutable_image "${resolved_image}"

if [[ -e "${error_hub_current_state}" || -L "${error_hub_current_state}" ]]; then
  error_hub_read_state "${error_hub_current_state}"
  had_previous=1
  previous_image="${ERROR_HUB_STATE_IMAGE}"
  private_origin="${ERROR_HUB_STATE_PRIVATE_ORIGIN}"
  if [[ "${ERROR_HUB_STATE_SHA}" == "${request_sha}" ]]; then
    if [[ "${previous_image}" != "${resolved_image}" ]]; then
      printf 'The committed image for this SHA differs from the approved release.\n' >&2
      exit 1
    fi
    if [[ -e "${error_hub_routing_pending}" ]]; then
      printf 'Routing recovery is pending for the committed release.\n' >&2
      exit 1
    fi
    # A second valid delivery must not make the running release its own
    # rollback target. Check the actual Compose container before acknowledging it.
    container_id="$(ERROR_HUB_IMAGE="${resolved_image}" ERROR_HUB_PRIVATE_ORIGIN="${private_origin}" \
      error_hub_docker_compose ps -q sentrybox)"
    if [[ -z "${container_id}" ]] || [[ "$(docker inspect --type container \
      --format '{{.Config.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' \
      "${container_id}")" != "${resolved_image} running healthy" ]]; then
      printf 'The running Compose service does not match the healthy committed release.\n' >&2
      exit 1
    fi
    printf 'SentryBox is already running the approved release %s.\n' "${request_sha}"
    exit 0
  fi
else
  readonly private_origin_file="${error_hub_state_directory}/private-origin"
  if ! error_hub_require_root_private_file \
    "${private_origin_file}" "SentryBox private origin"; then
    printf 'Initial deployment requires the installed private origin.\n' >&2
    exit 1
  fi
  IFS= read -r private_origin <"${private_origin_file}"
  error_hub_require_private_origin "${private_origin}"
fi
readonly had_previous previous_image private_origin

error_hub_select_project_config
if (( had_previous == 1 )); then error_hub_pause_project_provision "${previous_image}"; fi
provision_manifest="$(sha256sum -- "${error_hub_project_config}")"
ERROR_HUB_PRIVATE_ORIGIN="${private_origin}" \
  "${script_directory}/preflight.sh" "${resolved_image}"

maintenance_active=1
error_hub_apply_caddy_fragment "${error_hub_caddy_maintenance_source}"

backup_image="${resolved_image}"
if (( had_previous == 1 )); then
  backup_image="${previous_image}"
fi
readonly backup_image
generation_directory="$(mktemp -d "${error_hub_backup_directory}/release.XXXXXXXXXXXX")"
readonly generation="${generation_directory##*/}"
if (( had_previous == 1 )); then
  install -m 0600 "${error_hub_current_state}" "${generation_directory}/previous.env"
else
  : >"${generation_directory}/initial-release"
fi
"${script_directory}/backup.sh" predeploy "${backup_image}" "${generation}" >/dev/null

readonly predeploy_backup="${generation_directory}/predeploy.sqlite"
if (( had_previous == 1 )) && [[ -f "${error_hub_database}" ]]; then
  if [[ ! -s "${predeploy_backup}" || -L "${predeploy_backup}" ]]; then
    printf 'Migration compatibility probe requires a safe pre-deployment backup.\n' >&2
    exit 1
  fi
  migration_probe_directory="$(
    mktemp -d "${error_hub_state_directory}/migration-probe.XXXXXX"
  )"
  case "${migration_probe_directory}" in
    "${error_hub_state_directory}/migration-probe."*) ;;
    *)
      printf 'Migration-probe temporary directory is outside deployment state.\n' >&2
      exit 1
      ;;
  esac
  migration_probe_cleanup_armed=1
  migration_probe="${migration_probe_directory}/migration-probe.sqlite"
  install -m 0600 "${predeploy_backup}" "${migration_probe}"
  docker run --rm --interactive \
    --user 0:0 \
    --network none \
    --read-only \
    --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --tmpfs /tmp:size=16m,mode=1777 \
    --label sentrybox-check=compatibility-new \
    --mount "type=bind,src=${migration_probe_directory},dst=/probe" \
    --entrypoint node \
    "${resolved_image}" \
    --input-type=module - migrate-probe \
    <"${database_operations}" >/dev/null
  # The previous image must be able to recover its own checkpoint even when
  # the candidate's migrated schema is intentionally forward-only.
  install -m 0600 "${predeploy_backup}" "${migration_probe}"
  docker run --rm --interactive \
    --user 0:0 \
    --network none \
    --read-only \
    --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --tmpfs /tmp:size=16m,mode=1777 \
    --label sentrybox-check=compatibility-previous \
    --mount "type=bind,src=${migration_probe_directory},dst=/probe" \
    --entrypoint node \
    "${previous_image}" \
    --input-type=module - migrate-probe \
    <"${database_operations}" >/dev/null
  rm -rf -- "${migration_probe_directory}"
  migration_probe_cleanup_armed=0
  migration_probe_directory=""
  migration_probe=""
fi

# Credential rotation or a manifest edit may have occurred during backup.
# A failed final check must not stop the still-running committed image.
error_hub_prepare_compose_up "${resolved_image}" "${private_origin}"
deployment_status=0
: >"${error_hub_routing_pending}"
runtime_changed=1
error_hub_compose_up_prepared "${resolved_image}" "${private_origin}" || deployment_status=$?
if (( deployment_status == 0 )); then
  error_hub_health_checks "${private_origin}" "${resolved_image}" || deployment_status=$?
fi
if (( deployment_status != 0 )); then
  printf 'New SentryBox image failed deployment health checks.\n' >&2
  exit "${deployment_status}"
fi

normal_route_status=0
restore_normal_caddy || normal_route_status=$?
if (( normal_route_status != 0 )); then
  printf 'Normal Caddy ingest routing could not be restored; deployment was not committed.\n' >&2
  exit "${normal_route_status}"
fi
public_route_status=0
error_hub_run_synthetic_public_check "${resolved_image}" public \
  || public_route_status=$?
if (( public_route_status != 0 )); then
  printf 'Public HTTPS ingest routing failed its deployment check.\n' >&2
  exit "${public_route_status}"
fi
if [[ -f "${predeploy_backup}" ]]; then
  "${script_directory}/backup.sh" retained-finalize "${backup_image}" "${generation}" >/dev/null
fi
error_hub_write_state \
  "${error_hub_current_state}" \
  "${resolved_image}" \
  "${private_origin}" \
  "${request_sha}" \
  "${generation}"
deployment_committed=1
maintenance_active=0
error_hub_verify_and_reopen_project_provision "${resolved_image}" "${private_origin}" "${provision_manifest%% *}"
rm -f -- "${error_hub_routing_pending}"
rm -rf -- "${error_hub_backup_directory}/failed-release"
# A forced kill can leave an uncommitted generation behind. Once this
# release is committed, reclaim obsolete checkpoints under the same lock.
for directory in "${error_hub_backup_directory}"/release.*; do
  if [[ "${directory##*/}" =~ ^release\.[A-Za-z0-9]{12}$ && "${directory}" != "${generation_directory}" ]]; then
    rm -rf -- "${directory}"
  fi
done
rm -f -- "${error_hub_previous_state}" "${error_hub_backup_directory}/predeploy.sqlite"

printf 'SentryBox deployed at %s using %s.\n' "${request_sha}" "${resolved_image}"
