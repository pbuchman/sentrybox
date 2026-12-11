#!/usr/bin/env bash
set -euo pipefail

readonly verify_image="${1:-sentrybox:verify}"
verify_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
readonly verify_root
verify_uid="$(id -u)"
readonly verify_uid
verify_gid="$(id -g)"
readonly verify_gid
readonly verify_container="sentrybox-verify-$$"
readonly verify_private_host="verify.sentrybox.invalid:8443"
verify_temp="$(mktemp -d /tmp/sentrybox-container.XXXXXX)"

cleanup() {
  docker rm --force "${verify_container}" >/dev/null 2>&1 || true
  case "${verify_temp}" in
    /tmp/sentrybox-container.*) rm -rf -- "${verify_temp}" ;;
    *) printf 'Refusing to remove unexpected path: %s\n' "${verify_temp}" >&2 ;;
  esac
}
trap cleanup EXIT

if [[ "${verify_uid}" == "0" || "${verify_gid}" == "0" ]]; then
  printf 'Run the container verifier as a non-root user.\n' >&2
  exit 1
fi
if [[ "${verify_image}" == "latest" || "${verify_image}" == *:latest ]]; then
  printf 'Mutable latest images are not accepted.\n' >&2
  exit 1
fi

mkdir -p "${verify_temp}/data"
# Materialize a fictional manifest from the exact bundled reference settings.
jq '.version = 3 | .profile = "home-dev-mixed"
  | .projects += [{"id":73,"slug":"verify-extra","name":"Synthetic verification","enabled":true}]
  | .ingestKeys += [{"id":"verify-extra-dev","projectId":73,"environment":"dev","allowedOrigins":[]}]' \
  "${verify_root}/deploy/home-dev/config.example.json" >"${verify_temp}/mixed-projects.json"
jq '(.projects[] | select(.id == 73) | .name) = "Mismatched binding"' \
  "${verify_temp}/mixed-projects.json" >"${verify_temp}/mixed-drift.json"

: >"${verify_temp}/env"
chmod 0600 "${verify_temp}/env"
readonly verify_runtime_references="CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD"
printf 'ERROR_HUB_REQUIRED_SECRET_REFERENCES=%s\n' \
  "${verify_runtime_references}" >"${verify_temp}/runtime.env"
chmod 0600 "${verify_temp}/runtime.env"

if [[ "$#" -eq 0 ]]; then
  docker build --tag "${verify_image}" "${verify_root}"
elif ! docker image inspect "${verify_image}" >/dev/null 2>&1; then
  docker pull "${verify_image}"
fi

image_user="$(docker image inspect --format '{{.Config.User}}' "${verify_image}")"
readonly image_user
if [[ ! "${image_user}" =~ ^[1-9][0-9]*:[1-9][0-9]*$ ]]; then
  printf 'Image default user must be a numeric non-root UID:GID.\n' >&2
  exit 1
fi

docker run --detach \
  --name "${verify_container}" \
  --user "${verify_uid}:${verify_gid}" \
  --read-only \
  --tmpfs /tmp:size=64m,mode=1777 \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --pids-limit 128 \
  --memory 512m \
  --publish 127.0.0.1::8080 \
  --publish 127.0.0.1::8081 \
  --publish 127.0.0.1::8082 \
  --mount "type=bind,src=${verify_temp}/data,dst=/data" \
  --mount "type=bind,src=${verify_temp}/env,dst=/run/secrets/sentrybox-env,readonly" \
  --mount "type=bind,src=${verify_root}/deploy/home-dev/config.example.json,dst=/run/config/sentrybox-projects.json,readonly" \
  --mount "type=bind,src=${verify_temp}/mixed-projects.json,dst=/run/config/mixed-projects.json,readonly" \
  --mount "type=bind,src=${verify_temp}/mixed-drift.json,dst=/run/config/mixed-drift.json,readonly" \
  --env ERROR_HUB_DATABASE_PATH=/data/error-hub.sqlite \
  --env ERROR_HUB_ENV_FILE=/run/secrets/sentrybox-env \
  --env ERROR_HUB_PRIVATE_ORIGIN="https://${verify_private_host}" \
  --env ERROR_HUB_PUBLIC_HOST=0.0.0.0 \
  --env ERROR_HUB_PUBLIC_PORT=8080 \
  --env ERROR_HUB_PRIVATE_HOST=0.0.0.0 \
  --env ERROR_HUB_PRIVATE_PORT=8081 \
  --env ERROR_HUB_WORKER_HOST=0.0.0.0 \
  --env ERROR_HUB_WORKER_PORT=8082 \
  --env ERROR_HUB_WORKER_PROJECT_SLUG=intexuraos-backend \
  --env ERROR_HUB_PUBLIC_INGEST_HOSTS=errors.intexuraos.cloud \
  --env ERROR_HUB_REQUIRED_SECRET_REFERENCES= \
  "${verify_image}" >/dev/null

public_port="$(docker port "${verify_container}" 8080/tcp | awk -F: 'NR==1 {print $NF}')"
readonly public_port
private_port="$(docker port "${verify_container}" 8081/tcp | awk -F: 'NR==1 {print $NF}')"
readonly private_port
worker_port="$(docker port "${verify_container}" 8082/tcp | awk -F: 'NR==1 {print $NF}')"
readonly worker_port

ready=false
for _attempt in {1..40}; do
  if curl --fail --silent --connect-timeout 1 --max-time 2 \
    "http://127.0.0.1:${public_port}/health/live" >/dev/null 2>&1 \
    && curl --fail --silent --connect-timeout 1 --max-time 2 \
      --header "Host: ${verify_private_host}" \
      "http://127.0.0.1:${private_port}/health/ready" >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 0.5
done
if [[ "${ready}" != "true" ]]; then
  docker logs "${verify_container}" >&2
  exit 1
fi

curl --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "Host: ${verify_private_host}" "http://127.0.0.1:${worker_port}/health/ready" \
  | jq -e '. == {"role":"worker","status":"ready"}' >/dev/null
worker_export_status="$(curl --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "Host: ${verify_private_host}" --output /dev/null --write-out '%{http_code}' \
  "http://127.0.0.1:${worker_port}/api/export")"
[[ "${worker_export_status}" == 404 ]]

runtime_user="$(docker inspect --format '{{.Config.User}}' "${verify_container}")"
readonly runtime_user
readonly_root="$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "${verify_container}")"
readonly readonly_root
memory_limit="$(docker inspect --format '{{.HostConfig.Memory}}' "${verify_container}")"
readonly memory_limit
pid_limit="$(docker inspect --format '{{.HostConfig.PidsLimit}}' "${verify_container}")"
readonly pid_limit
if [[ ! "${runtime_user}" =~ ^[1-9][0-9]*:[1-9][0-9]*$ ]]; then
  printf 'Running container user is not numeric non-root.\n' >&2
  exit 1
fi
if [[ "${readonly_root}" != "true" || "${memory_limit}" -le 0 || "${pid_limit}" -le 0 ]]; then
  printf 'Runtime hardening limits are missing.\n' >&2
  exit 1
fi
if docker exec "${verify_container}" touch /root-filesystem-must-be-read-only 2>/dev/null; then
  printf 'Container root filesystem is writable.\n' >&2
  exit 1
fi
if ! docker exec "${verify_container}" sh -c \
  'probe=/tmp/sentrybox-write-test; : >"${probe}" && rm "${probe}"'; then
  printf 'Container tmpfs is not writable.\n' >&2
  exit 1
fi
if ! docker exec "${verify_container}" test -s /etc/ssl/certs/ca-certificates.crt; then
  printf 'Runtime CA certificate bundle is missing.\n' >&2
  exit 1
fi
if docker exec "${verify_container}" sh -c \
  'command -v npm || command -v npx || command -v corepack || command -v yarn || command -v pnpm'; then
  printf 'Runtime image contains an unused package manager.\n' >&2
  exit 1
fi
if ! docker exec --env SENTRYBOX_PROJECT_PROFILE=home-dev "${verify_container}" node \
  scripts/admin/validate-project-config.mjs \
  --config /run/config/sentrybox-projects.json >/dev/null; then
  printf 'Runtime project configuration validator failed.\n' >&2
  exit 1
fi
if docker exec "${verify_container}" test -e /app/src \
  || docker exec "${verify_container}" test -e /app/test \
  || docker exec "${verify_container}" test -e /app/tsconfig.json; then
  printf 'Runtime image contains workspace source or test artifacts.\n' >&2
  exit 1
fi
if [[ ! -s "${verify_temp}/data/error-hub.sqlite" ]]; then
  printf 'SQLite database was not written to the bind-mounted data directory.\n' >&2
  exit 1
fi

if [[ "${SENTRYBOX_BROWSER_SMOKE:-0}" == "1" ]]; then
  node "${verify_root}/apps/web/e2e/packaged-smoke.mjs" "${verify_private_host}" "${private_port}" "${verify_temp}"
fi

# Seed the disposable database after Chromium has checked the empty operator UI.
# Discard the fixture's generated ingestion keys.
docker exec "${verify_container}" node scripts/admin/generate-project-config.mjs \
  --database /data/error-hub.sqlite --config /run/config/sentrybox-projects.json >/dev/null
readonly project_path=/api/0/projects/intexuraos
curl --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "Host: ${verify_private_host}" "http://127.0.0.1:${worker_port}${project_path}/intexuraos-backend/" \
  | jq -e '.id == "1" and .slug == "intexuraos-backend"' >/dev/null
curl --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "Host: ${verify_private_host}" "http://127.0.0.1:${private_port}${project_path}/intexuraos-web/" \
  | jq -e '.id == "2" and .slug == "intexuraos-web"' >/dev/null
worker_web_status="$(curl --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "Host: ${verify_private_host}" --output /dev/null --write-out '%{http_code}' \
  "http://127.0.0.1:${worker_port}${project_path}/intexuraos-web/")"
[[ "${worker_web_status}" == 404 ]]

# Verify that both explicit profiles reject the wrong manifest, and that the
# mixed operator flow joins, validates and revokes a key on a populated DB.
project_check() {
  local profile="$1" config="$2"
  shift 2
  docker exec --env "SENTRYBOX_PROJECT_PROFILE=${profile}" "${verify_container}" node \
    scripts/admin/validate-project-config.mjs --config "${config}" "$@" >/dev/null
}
if project_check home-dev /run/config/mixed-projects.json 2>/dev/null \
  || project_check home-dev-mixed /run/config/sentrybox-projects.json 2>/dev/null; then
  printf 'Runtime project configuration accepted the wrong profile.\n' >&2
  exit 1
fi
project_check home-dev-mixed /run/config/mixed-projects.json
project_check home-dev-mixed /run/config/mixed-projects.json --runtime-bindings /data/error-hub.sqlite
for mutation in add revoke; do
  docker exec "${verify_container}" node scripts/admin/manage-ingest-key.mjs \
    "${mutation}" --key verify-extra-dev --database /data/error-hub.sqlite \
    --config /run/config/mixed-projects.json \
    | docker exec --interactive "${verify_container}" node scripts/admin/manage-ingest-key.mjs \
      apply --database /data/error-hub.sqlite --config /run/config/mixed-projects.json >/dev/null
done
project_check home-dev-mixed /run/config/mixed-projects.json --database /data/error-hub.sqlite
project_check home-dev-mixed /run/config/mixed-projects.json --runtime-bindings /data/error-hub.sqlite
if project_check home-dev-mixed /run/config/mixed-drift.json --runtime-bindings /data/error-hub.sqlite 2>/dev/null; then
  printf 'Runtime project configuration accepted a mismatched persisted binding.\n' >&2
  exit 1
fi


docker stop --time 20 "${verify_container}" >/dev/null
exit_code="$(docker inspect --format '{{.State.ExitCode}}' "${verify_container}")"
readonly exit_code
if [[ "${exit_code}" != "0" ]]; then
  docker logs "${verify_container}" >&2
  printf 'Container did not stop cleanly.\n' >&2
  exit 1
fi

compose_config="$({
  ERROR_HUB_IMAGE="ghcr.io/pbuchman/sentrybox@sha256:0000000000000000000000000000000000000000000000000000000000000000" \
  ERROR_HUB_PRIVATE_ORIGIN="https://${verify_private_host}" \
  ERROR_HUB_RUNTIME_ENV_FILE="${verify_temp}/runtime.env" \
  docker compose --file "${verify_root}/deploy/home-dev/compose.yaml" config
})"
if ! printf '%s\n' "${compose_config}" \
  | grep -F "ERROR_HUB_REQUIRED_SECRET_REFERENCES: ${verify_runtime_references}" >/dev/null; then
  printf 'Compose did not render the persistent runtime reference list.\n' >&2
  exit 1
fi
if ERROR_HUB_IMAGE="ghcr.io/pbuchman/sentrybox@sha256:0000000000000000000000000000000000000000000000000000000000000000" \
  ERROR_HUB_PRIVATE_ORIGIN="https://${verify_private_host}" \
  ERROR_HUB_RUNTIME_ENV_FILE="${verify_temp}/missing-runtime.env" \
  docker compose --file "${verify_root}/deploy/home-dev/compose.yaml" config \
    >/dev/null 2>&1; then
  printf 'Compose accepted a missing persistent runtime environment file.\n' >&2
  exit 1
fi

printf 'SentryBox container contract verified.\n'
