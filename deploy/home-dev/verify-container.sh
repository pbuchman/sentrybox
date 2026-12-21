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
verify_temp="$(cd "${verify_temp}" && pwd -P)"

cleanup() {
  docker rm --force "${verify_container}" >/dev/null 2>&1 || true
  case "${verify_temp}" in
    /tmp/sentrybox-container.*|/private/tmp/sentrybox-container.*) rm -rf -- "${verify_temp}" ;;
    *) printf 'Refusing to remove unexpected path: %s\n' "${verify_temp}" >&2 ;;
  esac
}
trap cleanup EXIT
trap 'printf "Fixture check failed at line %s.\n" "${LINENO}" >&2' ERR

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

# shellcheck source=deploy/home-dev/common.sh disable=SC1091
source "${verify_root}/deploy/home-dev/common.sh"

start_fixture() {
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
    "$@" \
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
  private_port="$(docker port "${verify_container}" 8081/tcp | awk -F: 'NR==1 {print $NF}')"
  worker_port="$(docker port "${verify_container}" 8082/tcp | awk -F: 'NR==1 {print $NF}')"

  for _attempt in {1..40}; do
    if curl --disable --noproxy '*' --fail --silent --connect-timeout 1 --max-time 2 \
      "http://127.0.0.1:${public_port}/health/live" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  printf 'Packaged runtime failed public liveness.\n' >&2
  return 1
}

# The starter smoke intentionally exercises the explicit local profile.
if [[ "${SENTRYBOX_BROWSER_SMOKE:-0}" == "1" ]]; then
  start_fixture --env ERROR_HUB_AUTH_MODE=local
  node "${verify_root}/apps/web/e2e/packaged-smoke.mjs" "${verify_private_host}" "${private_port}" "${verify_temp}"
  docker stop --time 20 "${verify_container}" >/dev/null
  docker rm "${verify_container}" >/dev/null
fi

# Stage synthetic credentials with the real issuer. No Google request is
# needed for cold start, readiness, machine requests or the public listener.
auth="${verify_temp}/auth"
probes="${verify_temp}/probes"
mkdir -m 0700 "${auth}" "${probes}" "${verify_temp}/sessions"
(umask 077; printf '%s\n' '{"domain":"example.test","clientId":"demo.apps.googleusercontent.com","clientSecret":"fixture"}' >"${auth}/google.json")
issue_fixture() {
  node "${verify_root}/scripts/admin/issue-machine.mjs" --registry "${auth}/machines.json" \
    --client "$1" --id "$2" --output "$3" --format "$4" >/dev/null
}
issue_fixture probe probe-operator "${auth}/probe-operator.token" token
issue_fixture probe probe-operator "${probes}/probe-operator.header" header
issue_fixture probe probe-worker "${probes}/probe-worker.header" header
for client in monitor worker dev; do issue_fixture "${client}" "${client}" "${probes}/${client}.header" header; done
(umask 077; printf 'Authorization: Bearer %043d\n' 0 >"${probes}/invalid.header")

check_fixture_config() {
  error_hub_check_auth_image "${verify_image}" "https://${verify_private_host}" "${verify_uid}:${verify_gid}" "${auth}" "${probes}"
}
check_fixture_config
mv "${probes}/monitor.header" "${probes}/monitor.saved"
cp "${probes}/invalid.header" "${probes}/monitor.header"
if check_fixture_config 2>/dev/null; then
  printf 'Preflight accepted an unregistered probe.\n' >&2
  exit 1
fi
mv "${probes}/monitor.saved" "${probes}/monitor.header"

start_fixture --env ERROR_HUB_AUTH_MODE=google \
  --mount "type=bind,src=${auth},dst=/run/sentrybox-auth,readonly" \
  --mount "type=bind,src=${verify_temp}/sessions,dst=/sessions" \
  --env ERROR_HUB_GOOGLE_CONFIG_FILE=/run/sentrybox-auth/google.json \
  --env ERROR_HUB_MACHINE_REGISTRY_PATH=/run/sentrybox-auth/machines.json \
  --env ERROR_HUB_SESSION_PATH=/sessions/sessions.sqlite

healthcheck="$(ERROR_HUB_IMAGE="${verify_image}" ERROR_HUB_PRIVATE_ORIGIN="https://${verify_private_host}" \
  ERROR_HUB_RUNTIME_ENV_FILE="${verify_temp}/runtime.env" \
  docker compose --file "${verify_root}/deploy/home-dev/compose.yaml" config --format json \
  | jq -er '.services.sentrybox.healthcheck.test[3]')"
docker exec "${verify_container}" node -e "${healthcheck}"
if docker exec "${verify_container}" test -e /data/sessions.sqlite; then exit 1; fi
docker exec "${verify_container}" test -s /sessions/sessions.sqlite
check_status() {
  local expected="$1" port="$2" path="$3" status
  shift 3
  status="$(curl --disable --noproxy '*' --silent --show-error --connect-timeout 2 --max-time 5 \
    --header "Host: ${verify_private_host}" --output /dev/null --write-out '%{http_code}' \
    "$@" "http://127.0.0.1:${port}${path}")"
  [[ "${status}" == "${expected}" ]] || { printf 'Expected HTTP %s, received %s on %s.\n' "${expected}" "${status}" "${path}" >&2; return 1; }
}
for port in "${private_port}" "${worker_port}"; do
  check_status 401 "${port}" /health/ready
  check_status 401 "${port}" /health/ready --header "@${probes}/invalid.header"
done
check_status 200 "${private_port}" /health/ready --header "@${probes}/probe-operator.header"
check_status 200 "${private_port}" /metrics --header "@${probes}/monitor.header"
check_status 403 "${private_port}" /metrics --header "@${probes}/probe-operator.header"
check_status 403 "${worker_port}" /health/ready --header "@${probes}/probe-operator.header"
check_status 403 "${worker_port}" /api/export --header "@${probes}/worker.header"
curl --disable --noproxy '*' --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "@${probes}/probe-worker.header" --header "Host: ${verify_private_host}" \
  "http://127.0.0.1:${worker_port}/health/ready" \
  | jq -e '. == {"role":"worker","status":"ready"}' >/dev/null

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

# Seed the disposable database after Chromium has checked the empty operator UI.
# Discard the fixture's generated ingestion keys.
docker exec "${verify_container}" node scripts/admin/generate-project-config.mjs \
  --database /data/error-hub.sqlite --config /run/config/sentrybox-projects.json >/dev/null
readonly project_path=/api/0/projects/intexuraos
curl --disable --noproxy '*' --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "@${probes}/worker.header" --header "Host: ${verify_private_host}" "http://127.0.0.1:${worker_port}${project_path}/intexuraos-backend/" \
  | jq -e '.id == "1" and .slug == "intexuraos-backend"' >/dev/null
curl --disable --noproxy '*' --fail --silent --show-error --connect-timeout 2 --max-time 5 \
  --header "@${probes}/dev.header" --header "Host: ${verify_private_host}" "http://127.0.0.1:${private_port}${project_path}/intexuraos-web/" \
  | jq -e '.id == "2" and .slug == "intexuraos-web"' >/dev/null
check_status 404 "${worker_port}" "${project_path}/intexuraos-web/" --header "@${probes}/worker.header"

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

docker run --rm --interactive --network none --cap-drop ALL --cap-add CHOWN \
  --user 0:0 --security-opt no-new-privileges:true \
  --mount "type=bind,src=${verify_root}/deploy/home-dev/production-project.sh,dst=/fixture-launcher,readonly" \
  --entrypoint bash "${verify_image}" -s /fixture-launcher \
  <"${verify_root}/deploy/home-dev/test/production-project-launcher.fixture.sh"

# The packaged operator CLI runs separately with the admitted fixture DB.
# Use a synthetic opt-in; the receiving container never sees this authority.
readonly prod_fixture_authority="${verify_temp}/fixture-production-authority.json"
readonly prod_fixture_output="${verify_temp}/fixture-production-receipts"
readonly prod_fixture_slug="verify-operator-production"
readonly prod_fixture_operation="00000000-0000-4000-8000-000000000075"
prod_fixture_start="$(docker inspect --format '{{.Id}} {{.State.StartedAt}}' "${verify_container}")"
readonly prod_fixture_start
mkdir -m 0700 "${prod_fixture_output}"
# Some host bind mounts inherit the group of the temporary directory.
chgrp "${verify_gid}" "${prod_fixture_output}"
: >"${prod_fixture_authority}"
chmod 0660 "${prod_fixture_authority}"
prod_fixture_digest="$(sha256sum "${verify_temp}/mixed-projects.json" | cut -d ' ' -f1)"
node --input-type=module -e '
  import {randomBytes} from "node:crypto";
  import {readFileSync} from "node:fs";
  const config=JSON.parse(readFileSync(process.argv[1],"utf8"));
  process.stdout.write(JSON.stringify({
    id:75, slug:"verify-operator-production", name:"Synthetic production project",
    publicOrigin:config.publicBaseUrl, manifestSha256:process.argv[2],
    seed:randomBytes(32).toString("hex")
  }));
' "${verify_temp}/mixed-projects.json" "${prod_fixture_digest}" \
  | docker run --rm --interactive --network none --read-only --cap-drop ALL --cap-add CHOWN \
    --security-opt no-new-privileges:true --user "0:${verify_gid}" \
    --mount "type=bind,src=${prod_fixture_authority},dst=/fixture-authority" \
    --entrypoint sh "${verify_image}" -c \
    'cat > /fixture-authority && chown "0:$(id -g)" /fixture-authority && chmod 0640 /fixture-authority'

docker exec "${verify_container}" node scripts/admin/project-provision-control.mjs init \
  --database /data/error-hub.sqlite --config /run/config/mixed-projects.json \
  --mounted-sha256 "${prod_fixture_digest}" >/dev/null

run_prod_fixture() {
  docker run --rm --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --user "${verify_uid}:${verify_gid}" \
    --mount "type=bind,src=${verify_temp}/data,dst=/data" \
    --mount "type=bind,src=${verify_temp}/mixed-projects.json,dst=/run/config/sentrybox-projects.json,readonly" \
    --mount "type=bind,src=${prod_fixture_authority},dst=/run/operator-authority/production-project.json,readonly" \
    --mount "type=bind,src=${prod_fixture_output},dst=/run/operator-receipts" \
    --entrypoint node "${verify_image}" scripts/admin/operator-production-project.mjs "$@"
}
if docker exec "${verify_container}" node scripts/admin/operator-production-project.mjs reserve 2>/dev/null; then
  printf 'Serving container was able to provision a production project without operator authority.\n' >&2
  exit 1
fi
run_prod_fixture reserve >/dev/null
run_prod_fixture issue --operation-id "${prod_fixture_operation}" --out receipt.json >/dev/null
[[ "$(stat -c '%a:%u:%g' "${prod_fixture_output}/receipt.json")" == "600:${verify_uid}:${verify_gid}" ]]
jq -e '.state == "active" and .projectId == "75" and .environment == "prod" and (.dsn | startswith("https://"))' \
  "${prod_fixture_output}/receipt.json" >/dev/null
curl --disable --noproxy '*' --fail --silent --show-error --max-time 5 \
  --header "@${probes}/dev.header" --header "Host: ${verify_private_host}" "http://127.0.0.1:${private_port}/api/projects" \
  | jq -e --arg slug "${prod_fixture_slug}" 'any(.items[]; .slug == $slug and .enabled and .id == "75")' >/dev/null
run_prod_fixture disable --operation-id "${prod_fixture_operation}" >/dev/null
project_check home-dev-mixed /run/config/mixed-projects.json --runtime-bindings /data/error-hub.sqlite
[[ "$(docker inspect --format '{{.Id}} {{.State.StartedAt}}' "${verify_container}")" == "${prod_fixture_start}" ]]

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
