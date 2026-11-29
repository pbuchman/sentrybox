#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly script_directory
# shellcheck source=deploy/home-dev/common.sh
source "${script_directory}/common.sh"
readonly database_operations="${script_directory}/database-operations.mjs"

for executable in chown df docker flock install mktemp stat; do
  error_hub_require_command "${executable}"
done

mkdir -p "$(dirname "${error_hub_lock_file}")"
umask 077
# Serialize restore attempts, including the part after releasing deployment.lock.
exec 8>"${error_hub_state_directory}/restore-test.lock"
flock -n 8 || { printf 'A restore test is already running.\n' >&2; exit 1; }
identity=unknown
record_failure() {
  error_hub_write_restore_record "${error_hub_restore_attempt_file}" failure "${identity}"
}
trap 'record_failure' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
error_hub_write_restore_record "${error_hub_restore_attempt_file}" running "${identity}"
exec 9>"${error_hub_lock_file}"
if ! flock -n 9; then
  printf 'Restore validation cannot capture a snapshot while deployment or backup is active.\n' >&2
  exit 1
fi

error_hub_active_checkpoint
readonly backup_file="${ERROR_HUB_CHECKPOINT_FILE}"
readonly image="${ERROR_HUB_STATE_IMAGE}"
error_hub_require_root_private_file "${backup_file}" "Pre-deployment backup"

if [[ ! -f "${backup_file}" || -L "${backup_file}" \
  || ! -s "${backup_file}" ]]; then
  printf 'A non-empty regular pre-deployment backup is required for restore validation.\n' >&2
  exit 1
fi
identity="$(error_hub_checkpoint_identity "${backup_file}")"
error_hub_write_restore_record "${error_hub_restore_attempt_file}" running "${identity}"
backup_bytes="$(stat -c '%s' "${backup_file}")"
backup_links="$(stat -c '%h' "${backup_file}")"
readonly backup_bytes backup_links
if [[ "${backup_links}" != "1" ]]; then
  printf 'Pre-deployment backup must be singly linked.\n' >&2
  exit 1
fi
if [[ ! "${backup_bytes}" =~ ^[0-9]+$ ]] \
  || (( backup_bytes > 5 * 1024 * 1024 * 1024 )); then
  printf 'Pre-deployment backup exceeds the 5 GiB restore-test limit.\n' >&2
  exit 1
fi
available_kib="$(df -Pk "${error_hub_state_directory}" | awk 'NR == 2 { print $4 }')"
required_kib=$((15 * 1024 * 1024 + (backup_bytes + 1023) / 1024))
readonly available_kib required_kib
if [[ ! "${available_kib}" =~ ^[0-9]+$ ]] \
  || (( available_kib < required_kib )); then
  printf 'Restore validation requires backup staging space plus a 15 GiB host reserve.\n' >&2
  exit 1
fi

runtime_uid="${ERROR_HUB_RUNTIME_UID:-1000}"
runtime_gid="${ERROR_HUB_RUNTIME_GID:-1000}"
readonly runtime_uid runtime_gid
if [[ ! "${runtime_uid}" =~ ^[1-9][0-9]*$ \
  || ! "${runtime_gid}" =~ ^[1-9][0-9]*$ ]]; then
  printf 'Restore validation requires a numeric non-root runtime UID and GID.\n' >&2
  exit 1
fi

temporary_directory="$(
  mktemp -d "${error_hub_state_directory}/restore-test.XXXXXX"
)"
readonly temporary_directory
case "${temporary_directory}" in
  "${error_hub_state_directory}/restore-test."*) ;;
  *)
    printf 'Restore-test temporary directory is outside deployment state.\n' >&2
    exit 1
    ;;
esac
readonly restore_copy="${temporary_directory}/restore.sqlite"
readonly restore_container="sentrybox-restore-test-$$"
container_attempted=0
temporary_tree_present=1

cleanup_resources() {
  local cleanup_status=0
  if (( container_attempted == 1 )); then
    if docker rm --force "${restore_container}" >/dev/null 2>&1; then
      container_attempted=0
    else
      printf 'Restore-test container cleanup failed: %s\n' \
        "${restore_container}" >&2
      cleanup_status=1
    fi
  fi
  if (( temporary_tree_present == 1 )); then
    if rm -rf -- "${temporary_directory}" \
      && [[ ! -e "${temporary_directory}" \
        && ! -L "${temporary_directory}" ]]; then
      temporary_tree_present=0
    else
      printf 'Restore-test temporary-tree cleanup failed: %s\n' \
        "${temporary_directory}" >&2
      cleanup_status=1
    fi
  fi
  return "${cleanup_status}"
}

cleanup() {
  local exit_status=$?
  trap - EXIT INT TERM
  if ! cleanup_resources && (( exit_status == 0 )); then
    exit_status=1
  fi
  if (( exit_status != 0 )); then record_failure || exit_status=1; fi
  exit "${exit_status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

chmod 0700 "${temporary_directory}"
install -m 0600 "${backup_file}" "${restore_copy}"
chown "${runtime_uid}:${runtime_gid}" \
  "${temporary_directory}" "${restore_copy}"
exec 7<"${database_operations}"
flock -u 9
exec 9>&-

container_attempted=1
docker run --name "${restore_container}" --interactive \
  --user "${runtime_uid}:${runtime_gid}" \
  --network none \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --tmpfs /tmp:size=32m,mode=1777 \
  --label sentrybox-check=restore-test \
  --mount "type=bind,src=${temporary_directory},dst=/restore" \
  --entrypoint node \
  "${image}" \
  --input-type=module - restore-test \
  <&7
exec 7<&-

if ! cleanup_resources; then
  exit 1
fi

error_hub_write_restore_record "${error_hub_restore_success_file}" success "${identity}"
error_hub_write_restore_record "${error_hub_restore_attempt_file}" success "${identity}"

printf 'Pre-deployment SentryBox backup passed restore validation.\n'
