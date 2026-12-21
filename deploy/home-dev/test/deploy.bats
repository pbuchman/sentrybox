#!/usr/bin/env bats

setup() {
  repository_root="$(cd "${BATS_TEST_DIRNAME}/../../.." && pwd)"
  fixture_root="$(mktemp -d)"
  export ERROR_HUB_TEST_ROOT="${fixture_root}"
  export ERROR_HUB_TEST_MODE=1
  export ERROR_HUB_COMMAND_LOG="${fixture_root}/commands.log"
  export ERROR_HUB_FAKE_STATE="${fixture_root}/fake-state"
  export ERROR_HUB_EXPECTED_SHA="0123456789abcdef0123456789abcdef01234567"
  export ERROR_HUB_FAKE_HEAD_SHA="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  export ERROR_HUB_PRIVATE_ORIGIN="https://home-dev.example.ts.net:8443"
  export ERROR_HUB_RUNTIME_UID=1000
  export ERROR_HUB_RUNTIME_GID=1000
  export PATH="${fixture_root}/fake-bin:${PATH}"

  mkdir -p \
    "${fixture_root}/fake-bin" \
    "${fixture_root}/fake-state" \
    "${fixture_root}/etc/caddy/Caddyfile.d" \
    "${fixture_root}/etc/systemd/system" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev" \
    "${fixture_root}/var/lib/sentrybox/data" \
    "${fixture_root}/var/lib/sentrybox/backups" \
    "${fixture_root}/var/lib/sentrybox/auth" \
    "${fixture_root}/var/lib/sentrybox/sessions" \
    "${fixture_root}/opt/nodejs/current/bin" \
    "${fixture_root}/run/lock" \
    "${fixture_root}/var/lib/sentrybox-deploy"
  chmod 0700 "${fixture_root}/var/lib/sentrybox-deploy" "${fixture_root}/var/lib/sentrybox" \
    "${fixture_root}/var/lib/sentrybox/data" "${fixture_root}/var/lib/sentrybox/backups"
  chown 1000:1000 "${fixture_root}/var/lib/sentrybox/data"
  chmod 0700 "${fixture_root}/var/lib/sentrybox/auth" "${fixture_root}/var/lib/sentrybox/sessions"
  chown 1000:1000 "${fixture_root}/var/lib/sentrybox/auth" "${fixture_root}/var/lib/sentrybox/sessions"
  umask 077
  : >"${ERROR_HUB_COMMAND_LOG}"
  install -d -m 0700 "${fixture_root}/etc/sentrybox" "${fixture_root}/etc/sentrybox/probes"
  for probe in monitor probe-operator probe-worker; do
    printf 'Authorization: Bearer %043d\n' 0 >"${fixture_root}/etc/sentrybox/probes/${probe}.header"
  done

  cp "${repository_root}/deploy/home-dev/compose.yaml" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/compose.yaml"
  cp "${repository_root}/deploy/home-dev/config.example.json" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/config.example.json"
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox.caddy"
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox-maintenance.caddy" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox-maintenance.caddy"
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox-deploy.caddy" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox-deploy.caddy"
  cp "${repository_root}/deploy/home-dev/database-operations.mjs" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/database-operations.mjs"
  printf '{ import Caddyfile.d/*.caddy }\n' >"${fixture_root}/etc/caddy/Caddyfile"
  printf '%s\n' \
    'CODE_AGENT_HMAC_DEV=redacted' \
    'CODE_AGENT_HMAC_PROD=redacted' \
    >"${fixture_root}/var/lib/sentrybox/env"
  chmod 0600 "${fixture_root}/var/lib/sentrybox/env"
  chown 1000:1000 "${fixture_root}/var/lib/sentrybox/env"
  printf '%s\n' "${ERROR_HUB_PRIVATE_ORIGIN}" \
    >"${fixture_root}/var/lib/sentrybox-deploy/private-origin"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/private-origin"
  printf '%s\n' \
    'ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD' \
    >"${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  cat >"${fixture_root}/opt/nodejs/current/bin/node" <<'EOF'
#!/bin/sh
printf '%s\n' "${ERROR_HUB_FAKE_SYSTEM_NODE_VERSION:-v22.23.2}"
EOF
  chmod 0755 "${fixture_root}/opt/nodejs/current/bin/node"

  install_fake_commands
  write_valid_request
}

teardown() {
  PATH="${PATH#"${fixture_root}/fake-bin:"}"
  export PATH
  /bin/rm -rf "${fixture_root}"
}

write_valid_request() {
  printf '%s\n' \
    "{\"version\":1,\"repository\":\"pbuchman/sentrybox\",\"workflow\":\"Release SentryBox Image\",\"headSha\":\"${ERROR_HUB_EXPECTED_SHA}\"}" \
    >"${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json"
}

write_runtime_state() {
  image="${1:-ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa}"
  sha="${2:-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa}"
  cat >"${fixture_root}/var/lib/sentrybox-deploy/current.env" <<EOF
ERROR_HUB_IMAGE=${image}
ERROR_HUB_PRIVATE_ORIGIN=${ERROR_HUB_PRIVATE_ORIGIN}
ERROR_HUB_DEPLOYED_SHA=${sha}
EOF
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/current.env"
}

install_fake_commands() {
  cat >"${fixture_root}/fake-bin/df" <<'EOF'
#!/bin/sh
available="${ERROR_HUB_FAKE_AVAILABLE_KIB:-40000000}"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n'
printf '/dev/fake 50000000 10000000 %s 20%% /\n' "${available}"
EOF

  cat >"${fixture_root}/fake-bin/ss" <<'EOF'
#!/bin/sh
if [ "${ERROR_HUB_FAKE_PORTS_BUSY:-0}" = 1 ]; then
  printf 'LISTEN 0 4096 127.0.0.1:8140 0.0.0.0:*\n'
  printf 'LISTEN 0 4096 127.0.0.1:8141 0.0.0.0:*\n'
fi
EOF

  cat >"${fixture_root}/fake-bin/git" <<'EOF'
#!/bin/sh
printf 'git %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
if [ "${ERROR_HUB_FAKE_BLOCK_FETCH:-0}" = 1 ]; then
  : >"${ERROR_HUB_FAKE_STATE}/fetch-blocked"
  sleep 0.4
fi
[ "$*" = 'ls-remote --exit-code https://github.com/pbuchman/sentrybox.git refs/heads/main' ] || exit 1
printf '%s\trefs/heads/main\n' "${ERROR_HUB_FAKE_MAIN_SHA:-${ERROR_HUB_EXPECTED_SHA}}"
EOF

  cat >"${fixture_root}/fake-bin/docker" <<'EOF'
#!/bin/sh
printf 'docker ERROR_HUB_IMAGE=%s %s\n' "${ERROR_HUB_IMAGE:-}" "$*" >>"${ERROR_HUB_COMMAND_LOG}"
case "$*" in
  *sentrybox-check=intake-recovery-schema*)
    [ "${ERROR_HUB_FAKE_RECOVERY_SCHEMA_FAIL:-0}" = 0 ]
    exit ;;
  *"--name sentrybox-intake-recovery"*) printf '%064d\n' 7; exit 0 ;;
  "inspect --type container "*" sentrybox-intake-recovery")
    printf '%064d %s %s\n' 7 "ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" "${ERROR_HUB_FAKE_INTAKE_STATUS:-running intake-only}"
    exit 0 ;;
  *sentrybox-check=auth-config*)
    cat >/dev/null
    if [ "${ERROR_HUB_FAKE_LEGACY_AUTH:-0}" = 1 ]; then exit 1; fi
    if [ "${ERROR_HUB_FAKE_LEGACY_PREVIOUS:-0}" = 1 ]; then
      case "$*" in *"sentrybox@sha256:aaaaaaaa"*) exit 1 ;; esac
    fi
    if [ "${ERROR_HUB_FAKE_AUTH_DRIFT:-0}" = 1 ]; then
      [ ! -e "${ERROR_HUB_FAKE_STATE}/validated-auth" ] || exit 1
      : >"${ERROR_HUB_FAKE_STATE}/validated-auth"
    fi
    exit 0 ;;
esac
case "$1 $2 $3" in
  "info  "|"compose version ") exit 0 ;;
esac
if [ "${ERROR_HUB_CONTROL_ONLY_FIXTURE:-0}" = 1 ] && [ "$1 $2" = 'ps --no-trunc' ]; then
  printf 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc\n'
  exit 0
fi
if printf ' %s ' "$*" | grep -q ' compose .* ps -q sentrybox '; then
  if [ -f "${ERROR_HUB_FAKE_STATE}/running-image" ] || [ "${ERROR_HUB_FAKE_PORTS_BUSY:-0}" = 1 ]; then
    printf 'existing-container\n'
  fi
  exit 0
fi
if [ "$1 $2 $3" = 'inspect --type container' ]; then
  [ -f "${ERROR_HUB_FAKE_STATE}/running-image" ] || exit 1
  printf '%s %s\n' "$(cat "${ERROR_HUB_FAKE_STATE}/running-image")" "${ERROR_HUB_FAKE_CONTAINER_STATE:-running healthy}"
  exit 0
fi
if [ "$1" = inspect ]; then
  printf '%s\n' '{"8080/tcp":[{"HostIp":"127.0.0.1","HostPort":"8140"}],"8081/tcp":[{"HostIp":"127.0.0.1","HostPort":"8141"}]}'
  exit 0
fi
if [ "$1" = pull ]; then
  [ "${ERROR_HUB_FAKE_PULL_FAIL:-0}" = 1 ] && exit 1
  printf 'Digest: %s\n' "${ERROR_HUB_FAKE_TAG_DIGEST:-sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb}"
  exit 0
fi
if [ "$1" = image ] && [ "$2" = inspect ]; then
  printf '%s\n' "${ERROR_HUB_FAKE_RESOLVED_IMAGE:-ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb}"
  exit 0
fi
if [ "$1" = rm ] && [ "${ERROR_HUB_FAKE_RESTORE_CLEANUP_FAIL:-0}" = 1 ]; then
  exit 1
fi
if printf ' %s ' "$*" | grep -q ' exec -T sentrybox sha256sum '; then
  sha256sum -- "${ERROR_HUB_PROJECT_CONFIG_FILE}"
  exit 0
fi
if printf ' %s ' "$*" | grep -q ' exec -T sentrybox test -r /run/secrets/sentrybox-project-provision '; then
  [ "${ERROR_HUB_FAKE_PROVISION_MOUNT_MISSING:-0}" = 0 ]
  exit
fi
if printf ' %s ' "$*" | grep -q ' exec -T sentrybox node scripts/admin/project-provision-control.mjs reopen '; then
  digest="$(printf '%s' "$*" | sed -n 's/.*--previous-sha256 \([^ ]*\).*/\1/p')"
  nonce="$(printf '%s' "$*" | sed -n 's/.*--transition-id \([^ ]*\).*/\1/p')"
  [ "$(cat "${ERROR_HUB_FAKE_STATE}/provision")" = "paused ${digest} ${nonce}" ] || exit 1
  printf 'ready %s' "${digest}" >"${ERROR_HUB_FAKE_STATE}/provision"
  exit 0
fi
if [ "$1" = compose ]; then
  case "$*" in *" stop --timeout 30 sentrybox") rm -f "${ERROR_HUB_FAKE_STATE}/running-image" ;; esac
  runtime_env="${ERROR_HUB_RUNTIME_ENV_FILE:-}"
  [ -n "${runtime_env}" ] && [ -f "${runtime_env}" ] || exit 1
  runtime_refs="$(sed -n 's/^ERROR_HUB_REQUIRED_SECRET_REFERENCES=//p' "${runtime_env}")"
  [ -n "${runtime_refs}" ] || exit 1
  printf 'docker RUNTIME_REFS=%s %s\n' "${runtime_refs}" "$*" >>"${ERROR_HUB_COMMAND_LOG}"
fi
if [ "$1" = run ]; then
  case "$*" in
    *" --runtime-bindings "*) [ "${ERROR_HUB_FAKE_STORED_BINDING_FAIL:-0}" = 1 ] && exit 1 ;;
    *"sentrybox-check=reload-integrity "*' preflight home-dev')
      [ "${ERROR_HUB_FAKE_LEGACY_BINDING_FAIL:-0}" = 1 ] && exit 1 ;;
  esac
  if printf "%s" "$*" | grep -q "SENTRYBOX_PROJECT_PROFILE=home-dev-mixed"; then
    [ "${ERROR_HUB_FAKE_PROFILE_FAIL:-0}" = 1 ] && exit 1
    case "$*" in
      *" ${ERROR_HUB_FAKE_INCOMPATIBLE_IMAGE:-no-incompatible-image} "*) exit 1 ;;
    esac
  fi
  if [ "${ERROR_HUB_FAKE_PREFLIGHT_FAIL:-0}" = 1 ] && printf '%s' "$*" | grep -q 'runtime-write'; then exit 1; fi
  if printf '%s' "$*" | grep -q ' retained-finalize'; then
    retained_root="$(printf '%s\n' "$*" | sed -n 's/.*src=\([^,]*\),dst=\/retained.*/\1/p')"
    retained_name="$(printf '%s\n' "$*" | sed -n 's#.* retained-finalize /retained/\([^ ]*\)$#\1#p')"
    [ -n "${retained_root}" ] || exit 1
    [ -n "${retained_name}" ] || exit 1
    [ -f "${retained_root}/${retained_name}" ] || exit 1
    if [ "${ERROR_HUB_FAKE_RETAINED_CRASH:-0}" = 1 ] \
      && [ ! -e "${ERROR_HUB_FAKE_STATE}/retained-crashed" ]; then
      : >"${ERROR_HUB_FAKE_STATE}/retained-crashed"
      kill -KILL "${PPID}"
      exit 1
    fi
    [ "${ERROR_HUB_FAKE_RETAINED_FAIL:-0}" = 1 ] && exit 1
    exit 0
  fi
  if printf '%s' "$*" | grep -q 'synthetic-prepare'; then
    data_root="$(printf '%s\n' "$*" | sed -n 's#.*src=\([^,]*\),dst=/data.*#\1#p')"
    context_name="$(printf '%s\n' "$*" | sed -n 's#.* synthetic-prepare /data/\([^ ]*\)$#\1#p')"
    context_file="${data_root}/${context_name}"
    printf '%s\n' '{"version":1,"keyId":5,"projectId":1,"publicKey":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","dsn":"https://dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd@errors.intexuraos.cloud/1","eventId":"cccccccccccccccccccccccccccccccc","envelope":"synthetic-envelope"}' \
      >"${context_file}"
    chmod 0600 "${context_file}"
    case "${ERROR_HUB_FAKE_SYNTHETIC_PREPARE_AFTER_CONTEXT:-}" in
      exit) exit 1 ;;
      term) kill -TERM "$$" ;;
    esac
    cat "${context_file}"
    exit 0
  fi
  if printf '%s' "$*" | grep -q 'synthetic-verify'; then
    [ "${ERROR_HUB_FAKE_SYNTHETIC_VERIFY_FAIL:-0}" = 1 ] && exit 1
    exit 0
  fi
  if printf '%s' "$*" | grep -q 'synthetic-cleanup'; then
    data_root="$(printf '%s\n' "$*" | sed -n 's#.*src=\([^,]*\),dst=/data.*#\1#p')"
    context_name="$(printf '%s\n' "$*" | sed -n 's#.* synthetic-cleanup /data/\([^ ]*\)$#\1#p')"
    context_file="${data_root}/${context_name}"
    [ "${ERROR_HUB_FAKE_SYNTHETIC_CLEANUP_FAIL:-0}" = 1 ] && exit 1
    rm -f "${context_file}"
    exit 0
  fi
  if [ "${ERROR_HUB_FAKE_RESTORE_FAIL:-0}" = 1 ] && printf '%s' "$*" | grep -q ' restore-test'; then
    exit 1
  fi
  if printf '%s' "$*" | grep -q ' restore-test'; then
    restore_root="$(printf '%s\n' "$*" | sed -n 's/.*src=\([^,]*\),dst=\/restore.*/\1/p')"
    [ -n "${restore_root}" ] || exit 1
    [ -f "${restore_root}/restore.sqlite" ] || exit 1
    cp "${restore_root}/restore.sqlite" "${ERROR_HUB_FAKE_STATE}/restore-copy"
    if [ "${ERROR_HUB_FAKE_RESTORE_EXTRA:-0}" = 1 ]; then
      printf 'extra\n' >"${restore_root}/unexpected-artifact"
    fi
    exit 0
  fi
  if [ "${ERROR_HUB_FAKE_BACKUP_FAIL:-0}" = 1 ] && printf '%s' "$*" | grep -q ' online-backup'; then
    exit 1
  fi
  if printf '%s' "$*" | grep -q ' online-backup'; then
    backup_root="$(printf '%s\n' "$*" | sed -n 's/.*src=\([^,]*\),dst=\/backup.*/\1/p')"
    [ -n "${backup_root}" ] || exit 1
    printf 'consistent-backup\n' >"${backup_root}/.predeploy.sqlite.tmp"
    chown 1000:1000 "${backup_root}/.predeploy.sqlite.tmp"
    chmod 0600 "${backup_root}/.predeploy.sqlite.tmp"
    if [ "${ERROR_HUB_FAKE_BACKUP_OVERSIZE:-0}" = 1 ]; then
      truncate -s 5368709121 "${backup_root}/.predeploy.sqlite.tmp"
    fi
  fi
  if [ "${ERROR_HUB_FAKE_COMPAT_FAIL:-0}" = 1 ] && printf '%s' "$*" | grep -q 'compatibility-previous'; then
    exit 1
  fi
  if printf '%s' "$*" | grep -q 'rollback-restore'; then
    data_root="$(printf '%s\n' "$*" | sed -n 's#.*src=\([^,]*\),dst=/data.*#\1#p')"
    snapshot_root="$(printf '%s\n' "$*" | sed -n 's#.*src=\([^,]*\),dst=/snapshot.*#\1#p')"
    cp "${snapshot_root}/snapshot.sqlite" "${data_root}/error-hub.sqlite"
    chown 1000:1000 "${data_root}/error-hub.sqlite"
  fi
  if printf '%s' "$*" | grep -q 'provision-inspect'; then
    if [ -f "${ERROR_HUB_FAKE_STATE}/provision" ]; then
      cat "${ERROR_HUB_FAKE_STATE}/provision"
    else
      printf '%s' "${ERROR_HUB_FAKE_PROVISION_STATE:-absent}"
    fi
  fi
  if printf '%s' "$*" | grep -q 'sentrybox-check=provision-pause'; then
    digest="$(printf '%s' "$*" | sed -n 's/.*--previous-sha256 \([^ ]*\).*/\1/p')"
    nonce="$(printf '%s' "$*" | sed -n 's/.*--transition-id \([^ ]*\).*/\1/p')"
    [ "$(cat "${ERROR_HUB_FAKE_STATE}/provision")" = "ready ${digest}" ] || exit 1
    printf 'paused %s %s' "${digest}" "${nonce}" >"${ERROR_HUB_FAKE_STATE}/provision"
  fi
  if printf '%s' "$*" | grep -q 'rollback-integrity'; then
    [ "${ERROR_HUB_FAKE_PROBE_FAIL:-0}" = 1 ] && exit 125
    if [ "${ERROR_HUB_FAKE_INTEGRITY_FAIL:-0}" = 1 ]; then
      printf 'recovery-required'
    else
      printf 'valid'
    fi
  fi
  if printf '%s' "$*" | grep -q 'validate-checkpoint'; then
    [ "${ERROR_HUB_FAKE_CHECKPOINT_FAIL:-0}" = 1 ] && exit 1
  fi
  exit 0
fi
if printf ' %s ' "$*" | grep -q ' compose .* up -d --wait --remove-orphans '; then
  count_file="${ERROR_HUB_FAKE_STATE}/compose-up-count"
  count=0
  [ -f "${count_file}" ] && count="$(cat "${count_file}")"
  count=$((count + 1))
  printf '%s\n' "${count}" >"${count_file}"
  if [ "${ERROR_HUB_FAKE_PREVIOUS_UP_FAILS:-0}" -ge "${count}" ] && [ "${count}" -gt 1 ]; then
    exit 1
  fi
  [ "${ERROR_HUB_FAKE_UP_FAIL:-0}" = 1 ] && [ "${count}" -eq 1 ] && exit 1
  printf '%s\n' "${ERROR_HUB_IMAGE}" >"${ERROR_HUB_FAKE_STATE}/running-image"
  exit 0
fi
exit 0
EOF

  cat >"${fixture_root}/fake-bin/curl" <<'EOF'
#!/bin/sh
printf 'curl %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
case "$*" in
  *api.github.com/repos/pbuchman/sentrybox/actions/workflows/*)
    jq -n --arg sha "${ERROR_HUB_EXPECTED_SHA}" --arg branch "${ERROR_HUB_FAKE_APPROVED_BRANCH:-main}" '{
      total_count:1,workflow_runs:[{repository:{full_name:"pbuchman/sentrybox"},
      head_repository:{full_name:"pbuchman/sentrybox"},head_sha:$sha,head_branch:$branch,
      event:"push",path:".github/workflows/release-image.yml",status:"completed",conclusion:"success",id:42,run_attempt:2}]}'
    exit 0 ;;
  *api.github.com/repos/pbuchman/sentrybox/actions/runs/42/attempts/2/jobs*)
    jq -n --arg sha "${ERROR_HUB_EXPECTED_SHA}" --arg conclusion "${ERROR_HUB_FAKE_APPROVAL_CONCLUSION:-success}" --arg digest "${ERROR_HUB_FAKE_APPROVED_DIGEST:-sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb}" '{
      total_count:1,jobs:[{run_id:42,run_attempt:2,head_sha:$sha,status:"completed",conclusion:$conclusion,
      name:("Approved release "+$digest)}]}'
    exit 0 ;;
esac
if [ "${ERROR_HUB_FAKE_READINESS_BLOCK:-0}" = 1 ]; then
  count=0
  [ -f "${ERROR_HUB_FAKE_STATE}/compose-up-count" ] && count="$(cat "${ERROR_HUB_FAKE_STATE}/compose-up-count")"
  if [ "${count}" -eq 1 ]; then
    : >"${ERROR_HUB_FAKE_STATE}/readiness-blocked"
    sleep 0.4
  fi
fi
if [ "${ERROR_HUB_FAKE_READINESS_FAIL:-0}" = 1 ]; then
  count=0
  [ -f "${ERROR_HUB_FAKE_STATE}/compose-up-count" ] && count="$(cat "${ERROR_HUB_FAKE_STATE}/compose-up-count")"
  [ "${count}" -eq 1 ] && exit 22
fi
case "$*" in
  *127.0.0.1:814[12]/health/ready)
    case "$*" in
      *"@"/*/probe-operator.header*8141/*) printf '200' ;;
      *"@"/*/probe-worker.header*8142/*)
        printf '{"role":"%s","status":"ready"}\n%s' "${ERROR_HUB_WORKER_ROLE:-worker}" "${ERROR_HUB_WORKER_STATUS:-200}" ;;
      *"@"*) exit 1 ;;
      *) printf '%s' "${ERROR_HUB_ANONYMOUS_STATUS:-401}" ;;
    esac
    exit 0 ;;
esac
headers_file=''
output_file=''
request_method='GET'
request_url=''
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dump-header) headers_file="$2"; shift 2 ;;
    --output) output_file="$2"; shift 2 ;;
    --request) request_method="$2"; shift 2 ;;
    http://*|https://*) request_url="$1"; shift ;;
    *) shift ;;
  esac
done
case "${request_url}" in
  http://127.0.0.1:9003/github/workflow-run)
    count_file="${ERROR_HUB_FAKE_STATE}/webhook-probe-count"
    count=0
    [ -f "${count_file}" ] && count="$(cat "${count_file}")"
    count=$((count + 1))
    printf '%s\n' "${count}" >"${count_file}"
    if [ "${count}" -le \
      "${ERROR_HUB_FAKE_WEBHOOK_STARTUP_REFUSALS:-0}" ]; then
      exit 7
    fi
    if [ "${ERROR_HUB_FAKE_WEBHOOK_TRANSIENT:-0}" = 1 ] \
      && [ "${count}" -ge 2 ]; then
      rm -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service"
      printf '%s\n' 0 \
        >"${ERROR_HUB_FAKE_STATE}/main-pid-sentrybox-deploy-webhook.service"
      printf '%s\n' 1 \
        >"${ERROR_HUB_FAKE_STATE}/restart-count-sentrybox-deploy-webhook.service"
      exit 7
    fi
    printf '400\nworkflow-run-v1'
    exit 0
    ;;
  https://errors.intexuraos.cloud/api/*/envelope/*)
    if [ "${request_method}" = 'OPTIONS' ] \
      && [ "${ERROR_HUB_FAKE_PUBLIC_OPTIONS_FAIL:-0}" = 1 ]; then
      exit 22
    fi
    if [ "${request_method}" = 'POST' ] \
      && [ "${ERROR_HUB_FAKE_PUBLIC_POST_FAIL:-0}" = 1 ]; then
      exit 22
    fi
    ;;
esac
if printf '%s' "${request_url}" | grep -q '/api/1/envelope/'; then
  cors_origin='https://deployment-health.invalid'
  [ "${ERROR_HUB_FAKE_CORS_FAIL:-0}" = 1 ] && cors_origin='https://wrong.invalid'
  if [ "${request_method}" = 'OPTIONS' ]; then
    [ -z "${headers_file}" ] || printf '%s\n' \
      'HTTP/2 204' \
      "access-control-allow-origin: ${cors_origin}" \
      'access-control-allow-methods: POST, OPTIONS' \
      'access-control-allow-headers: Content-Type, Content-Encoding, X-Sentry-Auth' \
      >"${headers_file}"
    printf '204'
  else
    [ -z "${headers_file}" ] || printf '%s\n' \
      'HTTP/2 200' \
      "access-control-allow-origin: ${cors_origin}" \
      >"${headers_file}"
    [ -z "${output_file}" ] || printf '%s\n' \
      '{"id":"cccccccccccccccccccccccccccccccc"}' >"${output_file}"
    printf '200'
  fi
fi
exit 0
EOF

  cat >"${fixture_root}/fake-bin/mv" <<'EOF'
#!/bin/sh
for argument in "$@"; do destination="${argument}"; done
if [ "${ERROR_HUB_FAKE_STATE_WRITE_FAIL:-0}" = 1 ] \
  && printf '%s' "${destination}" | grep -q '/current.env$'; then
  exit 1
fi
exec /bin/mv "$@"
EOF

  cat >"${fixture_root}/fake-bin/rm" <<'EOF'
#!/bin/sh
for argument in "$@"; do
  case "${argument}" in
    */restore-test.[A-Za-z0-9]*)
      [ "${ERROR_HUB_FAKE_RESTORE_TREE_CLEANUP_FAIL:-0}" = 1 ] && exit 1
      ;;
    */.retained-finalize)
      [ "${ERROR_HUB_FAKE_RETAINED_CLEANUP_FAIL:-0}" = 1 ] && exit 1
      ;;
  esac
done
exec /bin/rm "$@"
EOF

  cat >"${fixture_root}/fake-bin/caddy" <<'EOF'
#!/bin/sh
printf 'caddy %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
printf 'caddy-env XDG_CONFIG_HOME=%s XDG_DATA_HOME=%s\n' \
  "${XDG_CONFIG_HOME:-}" "${XDG_DATA_HOME:-}" >>"${ERROR_HUB_COMMAND_LOG}"
if [ "${ERROR_HUB_FAKE_MAINTENANCE_VALIDATE_FAIL:-0}" = 1 ] \
  && grep -q 'temporarily unavailable' \
    "${ERROR_HUB_TEST_ROOT}/etc/caddy/Caddyfile.d/sentrybox.caddy"; then
  exit 1
fi
if [ "${ERROR_HUB_FAKE_STAGED_CADDY_VERIFY_FAIL:-0}" = 1 ]; then
  case "${PWD}" in
    */install-assets.*/caddy) exit 1 ;;
  esac
fi
exit 0
EOF

  cat >"${fixture_root}/fake-bin/systemctl" <<'EOF'
#!/bin/sh
printf 'systemctl %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
if [ "$1" = disable ]; then
  rm -f "${ERROR_HUB_FAKE_STATE}/enabled-$2"
  exit 0
fi
if [ "$1" = stop ]; then
  shift
  for unit in "$@"; do rm -f "${ERROR_HUB_FAKE_STATE}/active-${unit}"; done
  exit 0
fi
if [ "$1" = enable ]; then
  shift
  activate=0
  if [ "$1" = --now ]; then
    activate=1
    shift
  fi
  for unit in "$@"; do
    if [ "${ERROR_HUB_FAKE_TIMER_START_FAIL:-}" = "${unit}" ]; then
      exit 1
    fi
    : >"${ERROR_HUB_FAKE_STATE}/enabled-${unit}"
    if [ "${activate}" = 1 ]; then
      : >"${ERROR_HUB_FAKE_STATE}/active-${unit}"
    fi
  done
  exit 0
fi
if [ "$1" = restart ]; then
  [ "${ERROR_HUB_FAKE_WEBHOOK_RESTART_FAIL:-0}" = 1 ] && exit 1
  : >"${ERROR_HUB_FAKE_STATE}/active-$2"
  printf '%s\n' 4242 >"${ERROR_HUB_FAKE_STATE}/main-pid-$2"
  printf '%s\n' 0 >"${ERROR_HUB_FAKE_STATE}/restart-count-$2"
  exit 0
fi
if [ "$1" = show ]; then
  unit="$2"
  case "$*" in
    *--property=UnitPath*)
      [ "${ERROR_HUB_CONTROL_ONLY_FIXTURE:-0}" = 1 ] || exit 1
      printf '%s\n' '/etc/systemd/system /run/systemd/system /usr/lib/systemd/system'
      ;;
    *--property=ActiveState*)
      if [ -f "${ERROR_HUB_FAKE_STATE}/active-${unit}" ]; then
        printf '%s\n' active
      else
        printf '%s\n' inactive
      fi
      ;;
    *--property=FragmentPath*|*--property=WorkingDirectory*|*--property=Exec*)
      [ "${ERROR_HUB_CONTROL_ONLY_FIXTURE:-0}" = 1 ] || exit 1
      name="${unit}"
      [ "${unit}" != sentrybox-deploy-request@guard-inspect.service ] || name=sentrybox-deploy-request@.service
      fragment="${ERROR_HUB_TEST_ROOT}/etc/systemd/system/${name}"
      property="${3#--property=}"
      if [ "${property}" = FragmentPath ]; then
        printf '%s\n' "${fragment}"
      else
        value="$(sed -n "s/^${property}=//p" "${fragment}")"
        if [ "${property}" = WorkingDirectory ]; then
          printf '%s\n' "${value}"
        elif [ -n "${value}" ]; then
          if [ "${name}:${property}" = sentrybox-deploy.service:ExecStopPost ] && [ -f "${ERROR_HUB_FAKE_STATE}/stale-effective-deploy-reconcile" ]; then
            value="/opt/sentrybox-control/releases/${ERROR_HUB_FAKE_HEAD_SHA}/deploy/home-dev/deploy.sh --reconcile-route"
          fi
          printf '{ path=%s ; argv[]=%s ; ignore_errors=no ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 }\n' "${value%% *}" "${value}"
        fi
      fi
      ;;
    *--property=DropInPaths*)
      path="${ERROR_HUB_TEST_ROOT}/etc/systemd/system/${unit}.d/90-provision-v9-rollout-hold.conf"
      [ ! -f "${path}" ] || printf '%s\n' "${path}"
      ;;
    *--property=SubState*)
      if [ -f "${ERROR_HUB_FAKE_STATE}/active-${unit}" ]; then
        printf '%s\n' running
      else
        printf '%s\n' failed
      fi
      ;;
    *--property=MainPID*)
      if [ -f "${ERROR_HUB_FAKE_STATE}/main-pid-${unit}" ]; then
        cat "${ERROR_HUB_FAKE_STATE}/main-pid-${unit}"
      else
        printf '%s\n' 0
      fi
      ;;
    *--property=NRestarts*)
      if [ -f "${ERROR_HUB_FAKE_STATE}/restart-count-${unit}" ]; then
        cat "${ERROR_HUB_FAKE_STATE}/restart-count-${unit}"
      else
        printf '%s\n' 0
      fi
      ;;
    *) exit 1 ;;
  esac
  exit 0
fi
if [ "$1" = is-enabled ] && [ "$2" = --quiet ]; then
  [ -f "${ERROR_HUB_FAKE_STATE}/enabled-$3" ]
  exit
fi
if [ "$1" = is-active ] && [ "$2" = --quiet ]; then
  [ -f "${ERROR_HUB_FAKE_STATE}/active-$3" ]
  exit
fi
if [ "$1" = list-timers ]; then
  for unit in "$@"; do :; done
  if [ "${ERROR_HUB_FAKE_TIMER_NEXT_DELAY_ONCE:-}" = "${unit}" ] \
    && [ ! -f "${ERROR_HUB_FAKE_STATE}/timer-next-delayed-${unit}" ]; then
    : >"${ERROR_HUB_FAKE_STATE}/timer-next-delayed-${unit}"
    exit 0
  fi
  [ "${ERROR_HUB_FAKE_TIMER_NEXT_MISSING:-}" = "${unit}" ] && exit 0
  [ -f "${ERROR_HUB_FAKE_STATE}/active-${unit}" ] || exit 0
  printf 'Wed 2026-07-29 12:00:00 CEST 4min left n/a n/a %s %s\n' \
    "${unit}" "${unit%.timer}.service"
  exit 0
fi
if [ "$*" = 'reload caddy' ]; then
  count_file="${ERROR_HUB_FAKE_STATE}/caddy-reload-count"
  count=0
  [ -f "${count_file}" ] && count="$(cat "${count_file}")"
  count=$((count + 1))
  printf '%s\n' "${count}" >"${count_file}"
  cp "${ERROR_HUB_TEST_ROOT}/etc/caddy/Caddyfile.d/sentrybox.caddy" \
    "${ERROR_HUB_FAKE_STATE}/caddy-reload-${count}.caddy"
  if [ "${ERROR_HUB_FAKE_CADDY_RESTORE_FAIL:-0}" = 1 ] \
    && [ "${count}" -ge 2 ]; then
    exit 1
  fi
fi
exit 0
EOF

  cat >"${fixture_root}/fake-bin/systemd-analyze" <<'EOF'
#!/bin/sh
printf 'systemd-analyze %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
[ "${ERROR_HUB_FAKE_SYSTEMD_VERIFY_FAIL:-0}" = 1 ] && exit 1
exit 0
EOF

  cat >"${fixture_root}/fake-bin/tailscale" <<'EOF'
#!/bin/sh
printf 'tailscale %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
case "$*" in
  'serve status --json')
    if [ -f "${ERROR_HUB_FAKE_STATE}/worker-serve" ]; then
      printf '%s\n' '{"TCP":{"18442":{"HTTPS":true}},"Web":{"home-dev.example.ts.net:18442":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8142"}}}}}'
    elif [ -n "${ERROR_HUB_FAKE_WORKER_SERVE_AFTER_CHECK:-}" ] && [ -f "${ERROR_HUB_FAKE_STATE}/worker-serve-checked" ]; then
      printf '%s\n' "${ERROR_HUB_FAKE_WORKER_SERVE_AFTER_CHECK}"
    elif [ -n "${ERROR_HUB_FAKE_WORKER_SERVE:-}" ]; then
      printf '%s\n' "${ERROR_HUB_FAKE_WORKER_SERVE}"
    else
      printf '%s\n' '{}'
    fi
    touch "${ERROR_HUB_FAKE_STATE}/worker-serve-checked"
    exit 0 ;;
  'serve --yes --https=18442 off')
    rm -f "${ERROR_HUB_FAKE_STATE}/worker-serve"; exit 0 ;;
  'serve --yes --bg --https=18442 http://127.0.0.1:8142')
    touch "${ERROR_HUB_FAKE_STATE}/worker-serve"; exit 0 ;;
esac
[ "$*" = 'status --json' ] || exit 1
if [ -n "${ERROR_HUB_FAKE_TAILSCALE_STATUS:-}" ]; then
  printf '%s\n' "${ERROR_HUB_FAKE_TAILSCALE_STATUS}"
else
  printf '%s\n' '{"BackendState":"Running","Self":{"Online":true,"DNSName":"home-dev.example.ts.net."}}'
fi
EOF

cat >"${fixture_root}/fake-bin/sleep" <<'EOF'
#!/bin/sh
printf 'sleep %s\n' "$*" >>"${ERROR_HUB_COMMAND_LOG}"
if [ "${ERROR_HUB_FAKE_SLEEP_FAIL:-0}" = 1 ]; then
  exit 1
fi
if [ "$*" = 1 ]; then
  exit 0
fi
exec /bin/sleep "$@"
EOF

  for command in caddy systemctl systemd-analyze; do
    chmod +x "${fixture_root}/fake-bin/${command}"
  done

  chmod +x "${fixture_root}/fake-bin/"*
}

@test "ordinary control installation leaves the worker relay disabled without requiring Tailscale" {
  run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  [ ! -e "${fixture_root}/etc/sentrybox/worker-relay.env" ]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-worker-relay.socket" ]
  ! grep -Fq 'tailscale status' "${ERROR_HUB_COMMAND_LOG}"
}

@test "control installation preserves the selected release and maintenance route when recovery is pending under the deployment lock" {
  control="${fixture_root}/opt/sentrybox-control"
  selected="releases/${ERROR_HUB_FAKE_HEAD_SHA}"
  mkdir -p "${control}/releases"
  mv "${control}/current" "${control}/${selected}"
  ln -s "${selected}" "${control}/current"
  route="${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  maintenance="${control}/current/deploy/home-dev/caddy-sentrybox-maintenance.caddy"
  cp "${maintenance}" "${route}"

  # Model the previous lock holder leaving maintenance pending just as this
  # installer acquires the lock. Checking before flock would miss the decision.
  export TEST_REAL_FLOCK
  TEST_REAL_FLOCK="$(command -v flock)"
  cat >"${fixture_root}/fake-bin/flock" <<'EOF'
#!/bin/sh
"${TEST_REAL_FLOCK}" "$@" || exit $?
if [ "$*" = '-n 9' ]; then
  : >"${ERROR_HUB_TEST_ROOT}/var/lib/sentrybox-deploy/deploy-routing.pending"
fi
EOF
  chmod +x "${fixture_root}/fake-bin/flock"
  run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *'routing recovery is pending'* ]]
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending" ]
  [ "$(readlink "${control}/current")" = "${selected}" ]
  cmp "${maintenance}" "${route}"
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox.service" ]
  ! grep -E 'systemd-analyze verify|systemctl reload caddy|systemctl daemon-reload' "${ERROR_HUB_COMMAND_LOG}"
}

@test "opt-in publishes the matching MagicDNS target privately and enables only the relay socket" {
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay

  [ "${status}" -eq 0 ]
  relay_environment="${fixture_root}/etc/sentrybox/worker-relay.env"
  [ "$(stat -c '%a:%u:%g:%h' "${relay_environment}")" = "600:0:0:1" ]
  [ "$(cat "${relay_environment}")" = 'SENTRYBOX_WORKER_RELAY_TARGET=home-dev.example.ts.net:18442' ]
  grep -F 'systemd-analyze verify' "${ERROR_HUB_COMMAND_LOG}" \
    | grep -F 'sentrybox-worker-relay.socket' | grep -F 'sentrybox-worker-relay.service'
  [ -f "${fixture_root}/etc/systemd/system/sentrybox-worker-relay.socket" ]
  [ -f "${fixture_root}/etc/systemd/system/sentrybox-worker-relay.service" ]
  [ -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.socket" ]
  [ ! -e "${ERROR_HUB_FAKE_STATE}/enabled-sentrybox-worker-relay.service" ]
  [ ! -e "${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.service" ]
}

@test "a control update refreshes an enabled relay without a second opt-in" {
  : >"${ERROR_HUB_FAKE_STATE}/enabled-sentrybox-worker-relay.socket"

  run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  grep -Fx 'systemctl enable --now sentrybox-worker-relay.socket' "${ERROR_HUB_COMMAND_LOG}"
  [ -f "${fixture_root}/etc/sentrybox/worker-relay.env" ]
}

@test "an already enabled relay and exact mapping stay off during a legacy control upgrade until authenticated retry" {
  local state="${ERROR_HUB_FAKE_STATE}" installer="${repository_root}/deploy/home-dev/install.sh"
  local socket=sentrybox-worker-relay.socket
  write_runtime_state
  touch "${state}/active-sentrybox.service" "${state}/enabled-${socket}" "${state}/active-${socket}" \
    "${state}/active-sentrybox-worker-relay.service" "${state}/worker-serve"
  export ERROR_HUB_ANONYMOUS_STATUS=200
  run "${installer}" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]
  [[ "${output}" == *'Worker relay deferred'* ]]
  [ -f "${state}/active-sentrybox.service" ]
  [ ! -f "${state}/enabled-${socket}" ]
  [ ! -f "${state}/active-${socket}" ]
  [ ! -f "${state}/active-sentrybox-worker-relay.service" ]
  [ ! -f "${state}/worker-serve" ]
  grep -Fx 'tailscale serve --yes --https=18442 off' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -Eq 'probe-worker.header|--bg --https=18442|^systemctl (enable|restart).*worker-relay' "${ERROR_HUB_COMMAND_LOG}"

  unset ERROR_HUB_ANONYMOUS_STATUS
  : >"${ERROR_HUB_COMMAND_LOG}"
  run "${installer}" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay
  [ "${status}" -eq 0 ]
  [ -f "${state}/active-${socket}" ]
  [ -f "${state}/enabled-${socket}" ]
  [ -f "${state}/worker-serve" ]
  awk '
    /probe-worker.header.*8142\/health\/ready/ { ready = NR }
    /serve --yes --bg --https=18442/ { mapped = NR }
    /systemctl enable --now sentrybox-worker-relay.socket/ { enabled = NR }
    END { exit !(ready && ready < mapped && mapped < enabled) }
  ' "${ERROR_HUB_COMMAND_LOG}"
}

@test "worker Serve rejects denied probes and the wrong role before activating the mapping or socket" {
  local target=home-dev.example.ts.net:18442
  export ERROR_HUB_WORKER_STATUS=403
  run "${repository_root}/deploy/home-dev/configure-worker-serve.sh" "${target}"
  [ "${status}" -ne 0 ]
  [ ! -f "${ERROR_HUB_FAKE_STATE}/worker-serve" ]
  unset ERROR_HUB_WORKER_STATUS
  export ERROR_HUB_WORKER_ROLE=operator
  run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay
  [ "${status}" -eq 0 ]
  [[ "${output}" == *'Worker relay deferred'* ]]
  [ ! -f "${ERROR_HUB_FAKE_STATE}/worker-serve" ]
  [ ! -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.socket" ]
  ! grep -Fq 'serve --yes --bg --https=18442' "${ERROR_HUB_COMMAND_LOG}"
}

@test "an enabled legacy relay migrates to the restricted mapping before reactivation" {
  : >"${ERROR_HUB_FAKE_STATE}/enabled-sentrybox-worker-relay.socket"
  install -d -m 0700 "${fixture_root}/etc/sentrybox"
  printf '%s\n' 'SENTRYBOX_WORKER_RELAY_TARGET=home-dev.example.ts.net:8443' >"${fixture_root}/etc/sentrybox/worker-relay.env"
  run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]
  [ "$(cat "${fixture_root}/etc/sentrybox/worker-relay.env")" = 'SENTRYBOX_WORKER_RELAY_TARGET=home-dev.example.ts.net:18442' ]
  grep -Fx 'systemctl stop sentrybox-worker-relay.socket sentrybox-worker-relay.service' "${ERROR_HUB_COMMAND_LOG}"
  grep -Fx 'tailscale serve --yes --bg --https=18442 http://127.0.0.1:8142' "${ERROR_HUB_COMMAND_LOG}"
}

@test "read-only worker preflight ignores TCP, Web and Funnel mappings on other ports" {
  export ERROR_HUB_FAKE_WORKER_SERVE='{
    "TCP":{"8443":{"HTTPS":true},"8444":{"HTTPS":true},"8445":{"TCPForward":"127.0.0.1:9001"}},
    "Web":{"home-dev.example.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8141"}}},
           "home-dev.example.ts.net:8444":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:9000"}}}},
    "AllowFunnel":{"home-dev.example.ts.net:8444":true}
  }'
  run "${repository_root}/deploy/home-dev/configure-worker-serve.sh" --check home-dev.example.ts.net:18442
  [ "${status}" -eq 0 ]
  [ "$(cat "${ERROR_HUB_COMMAND_LOG}")" = 'tailscale serve status --json' ]
}

@test "a conflicting or public worker Serve mapping prevents relay activation" {
  for mapping in '{"TCP":{"18442":{"HTTPS":true}},"Web":{"home-dev.example.ts.net:18442":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8141"}}}}}' '{"AllowFunnel":{"home-dev.example.ts.net:18442":true}}'; do
    export ERROR_HUB_FAKE_WORKER_SERVE="${mapping}"
    run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay
    [ "${status}" -ne 0 ]
    ! grep -Fq 'tailscale serve --yes --bg' "${ERROR_HUB_COMMAND_LOG}"
    [ ! -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.socket" ]
  done
}

@test "preflight conflict preserves the selected release, units and running legacy relay" {
  local control="${fixture_root}/opt/sentrybox-control"
  local old_sha="${ERROR_HUB_FAKE_HEAD_SHA}" new_sha="${ERROR_HUB_EXPECTED_SHA}"
  local units="${fixture_root}/etc/systemd/system" target="${fixture_root}/etc/sentrybox/worker-relay.env"
  local candidate="${control}/releases/${new_sha}/deploy/home-dev" unit
  mkdir -p "${control}/releases" "${candidate}"
  mv "${control}/current" "${control}/releases/${old_sha}"
  ln -s "releases/${old_sha}" "${control}/current"
  cp -a "${repository_root}/deploy/home-dev/." "${candidate}/"
  install -d -m 0700 "${fixture_root}/etc/sentrybox"
  printf '%s\n' 'SENTRYBOX_WORKER_RELAY_TARGET=home-dev.example.ts.net:8443' >"${target}"
  for unit in sentrybox.service sentrybox-worker-relay.socket sentrybox-worker-relay.service; do
    printf 'previous %s\n' "${unit}" >"${units}/${unit}"
    touch "${ERROR_HUB_FAKE_STATE}/active-${unit}"
  done
  touch "${ERROR_HUB_FAKE_STATE}/enabled-sentrybox-worker-relay.socket"
  export ERROR_HUB_FAKE_WORKER_SERVE='{"TCP":{"18442":{"HTTPS":true}},"Web":{"home-dev.example.ts.net:18442":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8141"}}}}}'

  run "${candidate}/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *'conflicting or public mapping'* ]]
  [ "$(readlink "${control}/current")" = "releases/${old_sha}" ]
  [ "$(cat "${target}")" = 'SENTRYBOX_WORKER_RELAY_TARGET=home-dev.example.ts.net:8443' ]
  for unit in sentrybox.service sentrybox-worker-relay.socket sentrybox-worker-relay.service; do
    [ "$(cat "${units}/${unit}")" = "previous ${unit}" ]
    [ -f "${ERROR_HUB_FAKE_STATE}/active-${unit}" ]
  done
  [ -f "${ERROR_HUB_FAKE_STATE}/enabled-sentrybox-worker-relay.socket" ]
  run grep -Eq '^systemctl (stop|restart|daemon-reload)|^tailscale serve --yes' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 1 ]

  unset ERROR_HUB_FAKE_WORKER_SERVE
  run "${candidate}/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]
  [ "$(readlink "${control}/current")" = "releases/${new_sha}" ]
  [ "$(cat "${target}")" = 'SENTRYBOX_WORKER_RELAY_TARGET=home-dev.example.ts.net:18442' ]
}

@test "relay activation rechecks a mapping which changed after the read-only preflight" {
  export ERROR_HUB_FAKE_WORKER_SERVE_AFTER_CHECK='{"AllowFunnel":{"home-dev.example.ts.net:18442":true}}'
  run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay
  [ "${status}" -ne 0 ]
  [[ "${output}" == *'conflicting or public mapping'* ]]
  run grep -Fq 'tailscale serve --yes' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 1 ]
  [ ! -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.socket" ]
}

@test "opt-in rejects unrelated origins, unsupported ports, and an offline local peer before publishing units" {
  local origin
  for origin in https://other.example.ts.net:8443 https://home-dev.example.ts.net:443; do
    run "${repository_root}/deploy/home-dev/install.sh" --private-origin "${origin}" --enable-worker-relay
    [ "${status}" -ne 0 ]
    [[ "${output}" == *"must match the online local Tailscale peer on port 8443"* ]]
  done

  export ERROR_HUB_FAKE_TAILSCALE_STATUS='{"BackendState":"Running","Self":{"Online":false,"DNSName":"home-dev.example.ts.net."}}'
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"must match the online local Tailscale peer on port 8443"* ]]
  [ ! -e "${fixture_root}/etc/sentrybox/worker-relay.env" ]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox.service" ]
}

@test "opt-in refuses a symlink at the protected relay target file" {
  install -d -m 0700 "${fixture_root}/etc/sentrybox"
  printf '%s\n' preserve >"${fixture_root}/unrelated"
  ln -s "${fixture_root}/unrelated" "${fixture_root}/etc/sentrybox/worker-relay.env"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"SentryBox worker relay environment must be a regular file"* ]]
  [ -L "${fixture_root}/etc/sentrybox/worker-relay.env" ]
  [ "$(cat "${fixture_root}/unrelated")" = preserve ]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox.service" ]
}

@test "failed staged unit verification preserves the installed worker relay target" {
  export ERROR_HUB_FAKE_SYSTEMD_VERIFY_FAIL=1
  relay_environment="${fixture_root}/etc/sentrybox/worker-relay.env"
  install -d -m 0700 "${fixture_root}/etc/sentrybox"
  printf '%s\n' 'SENTRYBOX_WORKER_RELAY_TARGET=prior.example.ts.net:8443' >"${relay_environment}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --enable-worker-relay

  [ "${status}" -ne 0 ]
  grep -F 'systemd-analyze verify' "${ERROR_HUB_COMMAND_LOG}" | grep -F 'sentrybox-worker-relay.socket'
  [ "$(cat "${relay_environment}")" = 'SENTRYBOX_WORKER_RELAY_TARGET=prior.example.ts.net:8443' ]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-worker-relay.socket" ]
}

@test "install creates only the canonical Home Dev application paths with restrictive permissions" {
  # This install runs before the protected authentication directories are provisioned.
  rm -r "${fixture_root}/etc/sentrybox/probes"
  rmdir "${fixture_root}/var/lib/sentrybox/auth" "${fixture_root}/var/lib/sentrybox/sessions"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  [ -d "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev" ]
  [ -f "${fixture_root}/var/lib/sentrybox/env" ]
  [ -d "${fixture_root}/var/lib/sentrybox/data" ]
  [ -d "${fixture_root}/var/lib/sentrybox/backups" ]
  [ -d "${fixture_root}/etc/sentrybox" ]
  [ "$(stat -c '%a' "${fixture_root}/var/lib/sentrybox/env")" = 600 ]
  [ "$(stat -c '%a' "${fixture_root}/var/lib/sentrybox/data")" = 700 ]
  [ "$(stat -c '%a' "${fixture_root}/var/lib/sentrybox/backups")" = 700 ]
  [ "$(stat -c '%a' "${fixture_root}/etc/sentrybox")" = 700 ]
  [ "$(stat -c '%u:%g' "${fixture_root}/etc/sentrybox")" = '0:0' ]
  [ "$(stat -c '%a:%u:%g' "${fixture_root}/var/lib/sentrybox-deploy")" = '700:0:0' ]
  run find "${fixture_root}/etc/sentrybox" -mindepth 1 -print
  [ "${status}" -eq 0 ]
  [ -z "${output}" ]
  [ -f "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy" ]
  [ -f "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox-deploy.caddy" ]
  [ "$(stat -c '%a' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy")" = 644 ]
  [ "$(stat -c '%a' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox-deploy.caddy")" = 644 ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox-deploy.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox-deploy.caddy"
  [ -f "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service" ]
  [ -f "${fixture_root}/etc/systemd/system/sentrybox-deploy-bootstrap.service" ]
  [ -x "${repository_root}/deploy/home-dev/restore-test.sh" ]
  [ ! -e "${fixture_root}/etc/systemd/system/cloudflared.service" ]
  run grep -F 'systemd-analyze verify' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F "caddy validate --config ${fixture_root}/etc/caddy/Caddyfile" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -Fx \
    "caddy-env XDG_CONFIG_HOME=${fixture_root}/var/lib/sentrybox-deploy/caddy-validation/config XDG_DATA_HOME=${fixture_root}/var/lib/sentrybox-deploy/caddy-validation/data" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'systemctl reload caddy' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  caddy_validate_line="$(grep -n -F "caddy validate --config ${fixture_root}/etc/caddy/Caddyfile" \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  caddy_reload_line="$(grep -n -F 'systemctl reload caddy' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  [ "${caddy_validate_line}" -lt "${caddy_reload_line}" ]
  run grep -E 'systemctl (enable|start).*sentrybox-deploy-webhook' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  run grep -F 'systemctl restart sentrybox-deploy-webhook.service' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  run sh -c "find '${fixture_root}/var/lib/sentrybox' -mindepth 1 -maxdepth 1 -print | sed 's#.*/##' | sort"
  [ "${status}" -eq 0 ]
  [ "${output}" = $'backups\ndata\nenv' ]
}

@test "install restarts an already-active legacy webhook only after publishing the canonical unit" {
  webhook_secret="${fixture_root}/etc/sentrybox/github-webhook-secret"
  mkdir -p "${webhook_secret%/*}"
  chmod 0700 "${webhook_secret%/*}"
  printf '%064d\n' 0 >"${webhook_secret}"
  chmod 0600 "${webhook_secret}"
  printf '%s\n' \
    '[Service]' \
    'ExecStart=/usr/bin/node deploy/home-dev/deploy-webhook.mjs' \
    >"${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  grep -Fx \
    'ExecStart=/opt/nodejs/current/bin/node --jitless /opt/sentrybox-control/current/deploy/home-dev/deploy-webhook.mjs' \
    "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service"
  detect_line="$(grep -n -m1 -F \
    'systemctl is-active --quiet sentrybox-deploy-webhook.service' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  verify_line="$(grep -n -m1 -F 'systemd-analyze verify' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  reload_line="$(grep -n -m1 -F 'systemctl daemon-reload' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  enable_line="$(grep -n -m1 -Fx \
    'systemctl enable sentrybox-deploy-webhook.service' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  restart_line="$(grep -n -m1 -Fx \
    'systemctl restart sentrybox-deploy-webhook.service' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  active_lines="$(grep -n -F \
    'systemctl is-active --quiet sentrybox-deploy-webhook.service' \
    "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  final_active_line="$(printf '%s\n' "${active_lines}" | tail -n1)"
  [ "${detect_line}" -lt "${verify_line}" ]
  [ "${verify_line}" -lt "${reload_line}" ]
  [ "${reload_line}" -lt "${enable_line}" ]
  [ "${enable_line}" -lt "${restart_line}" ]
  [ "${restart_line}" -lt "${final_active_line}" ]
  [ -f "${ERROR_HUB_FAKE_STATE}/enabled-sentrybox-deploy-webhook.service" ]
  [ -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service" ]
}

@test "install allows bounded listener startup before proving webhook stability" {
  webhook_secret="${fixture_root}/etc/sentrybox/github-webhook-secret"
  mkdir -p "${webhook_secret%/*}"
  chmod 0700 "${webhook_secret%/*}"
  printf '%064d\n' 0 >"${webhook_secret}"
  chmod 0600 "${webhook_secret}"
  printf '%s\n' \
    '[Service]' \
    'ExecStart=/usr/bin/node deploy/home-dev/deploy-webhook.mjs' \
    >"${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service"
  export ERROR_HUB_FAKE_WEBHOOK_STARTUP_REFUSALS=1

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  [ "$(cat "${ERROR_HUB_FAKE_STATE}/webhook-probe-count")" -eq 9 ]
  [ -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service" ]
}

@test "install fails closed when the webhook stability wait fails" {
  webhook_secret="${fixture_root}/etc/sentrybox/github-webhook-secret"
  mkdir -p "${webhook_secret%/*}"
  chmod 0700 "${webhook_secret%/*}"
  printf '%064d\n' 0 >"${webhook_secret}"
  chmod 0600 "${webhook_secret}"
  printf '%s\n' \
    '[Service]' \
    'ExecStart=/usr/bin/node deploy/home-dev/deploy-webhook.mjs' \
    >"${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service"
  export ERROR_HUB_FAKE_SLEEP_FAIL=1

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"did not remain stable"* ]]
  [ "$(cat "${ERROR_HUB_FAKE_STATE}/webhook-probe-count")" -eq 2 ]
}

@test "install rejects a webhook that is only briefly active after restart" {
  webhook_secret="${fixture_root}/etc/sentrybox/github-webhook-secret"
  mkdir -p "${webhook_secret%/*}"
  chmod 0700 "${webhook_secret%/*}"
  printf '%064d\n' 0 >"${webhook_secret}"
  chmod 0600 "${webhook_secret}"
  printf '%s\n' \
    '[Service]' \
    'ExecStart=/usr/bin/node deploy/home-dev/deploy-webhook.mjs' \
    >"${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service"
  export ERROR_HUB_FAKE_WEBHOOK_TRANSIENT=1

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"did not remain stable"* ]]
  [ "$(cat "${ERROR_HUB_FAKE_STATE}/webhook-probe-count")" -eq 2 ]
}

@test "active webhook installation rejects an unsafe credential before publishing units" {
  webhook_secret="${fixture_root}/etc/sentrybox/github-webhook-secret"
  mkdir -p "${webhook_secret%/*}"
  chmod 0700 "${webhook_secret%/*}"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy-webhook.service"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"webhook credential"* ]]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service" ]

  printf '%064d\n' 0 >"${webhook_secret}"
  chmod 0644 "${webhook_secret}"
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"root-owned, mode 0600, and singly linked"* ]]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service" ]

  chmod 0600 "${webhook_secret}"
  ln "${webhook_secret}" "${webhook_secret}.second-link"
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"root-owned, mode 0600, and singly linked"* ]]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service" ]
}

@test "install requires the pinned root-owned system Node executable before publishing units" {
  node_binary="${fixture_root}/opt/nodejs/current/bin/node"
  rm -f "${node_binary}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"system Node.js v22.23.2"* ]]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service" ]

  cat >"${node_binary}" <<'EOF'
#!/bin/sh
printf '%s\n' v22.23.0
EOF
  chmod 0755 "${node_binary}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"system Node.js v22.23.2"* ]]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service" ]
}

@test "fresh installation requires exact service credentials before starting SentryBox" {
  credential_file="${fixture_root}/var/lib/sentrybox/env"
  rm -f "${credential_file}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"credential file must be a regular file"* ]]
  [ ! -e "${fixture_root}/etc/systemd/system/sentrybox.service" ]

  printf '%s\n' \
    'CODE_AGENT_HMAC_DEV=bootstrap-dev' \
    'CODE_AGENT_HMAC_PROD=bootstrap-prod' \
    >"${credential_file}"
  chmod 0600 "${credential_file}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  [ -f "${fixture_root}/etc/systemd/system/sentrybox.service" ]
}

@test "install starts every operational timer and verifies its next activation" {
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  for timer in \
    sentrybox-backup.timer \
    sentrybox-monitor.timer \
    sentrybox-restore-test.timer; do
    [ -f "${fixture_root}/fake-state/active-${timer}" ]
    grep -F "systemctl is-active --quiet ${timer}" "${ERROR_HUB_COMMAND_LOG}"
    grep -F "systemctl list-timers --all --no-legend --no-pager ${timer}" \
      "${ERROR_HUB_COMMAND_LOG}"
  done
}

@test "install waits for an immediate timer activation to expose its next activation" {
  export ERROR_HUB_FAKE_TIMER_NEXT_DELAY_ONCE=sentrybox-monitor.timer

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  [ "$(grep -Fc \
    'systemctl list-timers --all --no-legend --no-pager sentrybox-monitor.timer' \
    "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
}

@test "install fails when an operational timer did not start or has no next activation" {
  export ERROR_HUB_FAKE_TIMER_START_FAIL=sentrybox-monitor.timer
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -ne 0 ]

  unset ERROR_HUB_FAKE_TIMER_START_FAIL
  export ERROR_HUB_FAKE_TIMER_NEXT_MISSING=sentrybox-restore-test.timer
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"next activation"* ]]
  [ "$(grep -Fc \
    'systemctl list-timers --all --no-legend --no-pager sentrybox-restore-test.timer' \
    "${ERROR_HUB_COMMAND_LOG}")" -eq 36 ]
}

@test "install rejects a linked deployment state directory without mutating its target" {
  state_directory="${fixture_root}/var/lib/sentrybox-deploy"
  mv "${state_directory}" "${state_directory}.target"
  chmod 0755 "${state_directory}.target"
  ln -s "${state_directory}.target" "${state_directory}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"deployment state or private directory must be a regular directory"* ]]
  [ -L "${state_directory}" ]
  [ "$(stat -c '%a' "${state_directory}.target")" = 755 ]
}

@test "failed staged unit verification leaves installed unit and Caddy assets unchanged" {
  printf 'old-unit\n' \
    >"${fixture_root}/etc/systemd/system/sentrybox.service"
  printf 'old-caddy\n' \
    >"${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  export ERROR_HUB_FAKE_SYSTEMD_VERIFY_FAIL=1

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/etc/systemd/system/sentrybox.service")" = 'old-unit' ]
  [ "$(cat "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy")" = 'old-caddy' ]
}

@test "failed staged full Caddy verification leaves installed assets unchanged" {
  printf 'old-unit\n' \
    >"${fixture_root}/etc/systemd/system/sentrybox.service"
  printf 'old-caddy\n' \
    >"${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  export ERROR_HUB_FAKE_STAGED_CADDY_VERIFY_FAIL=1

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/etc/systemd/system/sentrybox.service")" = 'old-unit' ]
  [ "$(cat "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy")" = 'old-caddy' ]
  run grep -F 'caddy validate --config Caddyfile --adapter caddyfile' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "install creates and preserves the root-owned runtime reference state" {
  runtime_env="${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  rm -f "${runtime_env}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -eq 0 ]
  [ -f "${runtime_env}" ]
  [ "$(stat -c '%a' "${runtime_env}")" = 600 ]
  [ "$(stat -c '%u:%g' "${runtime_env}")" = '0:0' ]
  run grep -Fx \
    'ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD' \
    "${runtime_env}"
  [ "${status}" -eq 0 ]

  printf '%s\n' \
    'ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD' \
    'ERROR_HUB_GRAFANA_EXPLORE_URL=https://logs.example.grafana.net/explore?orgId=1&datasource=grafanacloud-logs' \
    >"${runtime_env}"
  chmod 0644 "${runtime_env}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -ne 0 ]
  [ "$(stat -c '%a' "${runtime_env}")" = 644 ]

  chmod 0600 "${runtime_env}"
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]
  [ "$(stat -c '%a' "${runtime_env}")" = 600 ]
  run grep -Fx \
    'ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD' \
    "${runtime_env}"
  [ "${status}" -eq 0 ]
  run grep -Fx \
    'ERROR_HUB_GRAFANA_EXPLORE_URL=https://logs.example.grafana.net/explore?orgId=1&datasource=grafanacloud-logs' \
    "${runtime_env}"
  [ "${status}" -eq 0 ]
}

@test "runtime state rejects an insecure Grafana Explore URL" {
  runtime_env="${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  printf '%s\n' \
    'ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD' \
    'ERROR_HUB_GRAFANA_EXPLORE_URL=http://logs.example.test/explore' \
    >"${runtime_env}"
  chmod 0600 "${runtime_env}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"Grafana Explore URL"* ]]
}

@test "runtime state rejects ambiguous Grafana Explore URL parameters and ports" {
  runtime_env="${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  for grafana_url in \
    'https://logs.example.test/explore?orgId=one&datasource=logs' \
    'https://logs.example.test/explore?orgId=1&orgId=2&datasource=logs' \
    'https://logs.example.test/explore?orgId=1&datasource=logs&extra=value' \
    'https://logs.example.test/explore?orgId=1&datasource=logs#fragment' \
    'https://logs.example.test:70000/explore?orgId=1&datasource=logs'; do
    printf '%s\n' \
      'ERROR_HUB_REQUIRED_SECRET_REFERENCES=CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD' \
      "ERROR_HUB_GRAFANA_EXPLORE_URL=${grafana_url}" \
      >"${runtime_env}"
    chmod 0600 "${runtime_env}"

    run "${repository_root}/deploy/home-dev/install.sh" \
      --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

    [ "${status}" -ne 0 ]
    [[ "${output}" == *"Grafana Explore URL"* ]]
  done
}

@test "runtime state rejects legacy forwarding references after the full cutover" {
  runtime_env="${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  printf '%s\n' \
    'ERROR_HUB_REQUIRED_SECRET_REFERENCES=LEGACY_SENTRY_DSN_BACKEND_DEV,LEGACY_SENTRY_DSN_BACKEND_PROD' \
    >"${runtime_env}"
  chmod 0600 "${runtime_env}"

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD"* ]]
}

@test "install and preflight reject invalid steady-state service credentials" {
  credential_file="${fixture_root}/var/lib/sentrybox/env"
  image="ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

  for credentials in \
    $'LEGACY_SENTRY_DSN_BACKEND_DEV=redacted\nCODE_AGENT_HMAC_DEV=redacted\nCODE_AGENT_HMAC_PROD=redacted' \
    $'CODE_AGENT_HMAC_DEV=redacted\nCODE_AGENT_HMAC_PROD=redacted\nUNRELATED_SECRET=redacted' \
    $'CODE_AGENT_HMAC_DEV=redacted' \
    $'CODE_AGENT_HMAC_DEV=redacted\nCODE_AGENT_HMAC_DEV=again\nCODE_AGENT_HMAC_PROD=redacted' \
    $'CODE_AGENT_HMAC_DEV=\nCODE_AGENT_HMAC_PROD=redacted'; do
    printf '%s\n' "${credentials}" >"${credential_file}"
    chmod 0600 "${credential_file}"

    run "${repository_root}/deploy/home-dev/install.sh" \
      --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
    [ "${status}" -ne 0 ]
    [[ "${output}" == *"service credential file"* ]]

    run "${repository_root}/deploy/home-dev/preflight.sh" "${image}"
    [ "${status}" -ne 0 ]
    [[ "${output}" == *"service credential file"* ]]
  done
}

@test "preflight refuses less than 15 GiB and immutable image violations" {
  export ERROR_HUB_FAKE_AVAILABLE_KIB=15728639
  run "${repository_root}/deploy/home-dev/preflight.sh" \
    "ghcr.io/pbuchman/sentrybox@sha256:$(printf 'b%.0s' $(seq 1 64))"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"15 GiB"* ]]

  export ERROR_HUB_FAKE_AVAILABLE_KIB=40000000
  run "${repository_root}/deploy/home-dev/preflight.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"immutable"* ]]

  run "${repository_root}/deploy/home-dev/preflight.sh" \
    "ghcr.io/pbuchman/sentrybox:latest"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"immutable"* ]]
}

@test "preflight proves the container runtime UID can write the data mount" {
  run "${repository_root}/deploy/home-dev/preflight.sh" \
    "ghcr.io/pbuchman/sentrybox@sha256:$(printf 'b%.0s' $(seq 1 64))"

  [ "${status}" -eq 0 ]
  run grep -F 'sentrybox-check=auth-config' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'runtime-write' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "preflight rejects a local authentication override before running Docker" {
  export ERROR_HUB_AUTH_MODE=local
  run "${repository_root}/deploy/home-dev/preflight.sh" \
    "ghcr.io/pbuchman/sentrybox@sha256:$(printf 'b%.0s' $(seq 1 64))"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"requires the google authentication profile"* ]]
  [ ! -s "${ERROR_HUB_COMMAND_LOG}" ]
}

@test "health checks exercise public CORS authenticated envelope parsing and persistence with cleanup" {
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"

  [ "${status}" -eq 0 ]
  grep -F -- "--header @${fixture_root}/etc/sentrybox/probes/probe-operator.header" "${ERROR_HUB_COMMAND_LOG}" | grep -F '8141/health/ready'
  grep -F -- "--header @${fixture_root}/etc/sentrybox/probes/probe-worker.header" "${ERROR_HUB_COMMAND_LOG}" | grep -F '8142/health/ready'
  ! grep -E 'Authorization: Bearer|\.header .*8140|\.header .*errors.intexuraos.cloud' "${ERROR_HUB_COMMAND_LOG}"
  run grep -F 'OPTIONS --header Host: errors.intexuraos.cloud' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'http://127.0.0.1:8140/api/1/envelope/?sentry_version=7&sentry_key=dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'Origin: https://deployment-health.invalid' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'X-Sentry-Auth: Sentry sentry_version=7' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'synthetic-verify' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "synthetic database checks use the runtime identity without mounting deployment state" {
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"

  [ "${status}" -eq 0 ]
  run grep -F -- '--user 1000:1000' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F -- 'dst=/state' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  run grep -E 'synthetic-(prepare|verify|cleanup) /data/synthetic-public-check\.[0-9]+\.json' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "synthetic database checks reject a root runtime identity before Docker" {
  export ERROR_HUB_RUNTIME_UID=0
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_synthetic_database_operation '${image}' synthetic-prepare /data/synthetic-public-check.1.json"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *'numeric non-root runtime UID and GID'* ]]
  run grep -F 'synthetic-prepare' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "failed synthetic persistence verification still removes the non-production fixture" {
  export ERROR_HUB_FAKE_SYNTHETIC_VERIFY_FAIL=1
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"

  [ "${status}" -ne 0 ]
  verify_line="$(grep -n 'synthetic-verify' "${ERROR_HUB_COMMAND_LOG}" | tail -1 | cut -d: -f1)"
  cleanup_line="$(grep -n 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}" | tail -1 | cut -d: -f1)"
  [ -n "${verify_line}" ]
  [ -n "${cleanup_line}" ]
  [ "${verify_line}" -lt "${cleanup_line}" ]
}

@test "synthetic public check rejects an invalid CORS response and still cleans up" {
  export ERROR_HUB_FAKE_CORS_FAIL=1
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"

  [ "${status}" -ne 0 ]
  run grep -F 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "synthetic cleanup failure preserves context and preflight recovers it before database validation" {
  export ERROR_HUB_FAKE_SYNTHETIC_CLEANUP_FAIL=1
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"

  [ "${status}" -ne 0 ]
  context_file="$(find "${fixture_root}/var/lib/sentrybox/data" \
    -maxdepth 1 -type f -name 'synthetic-public-check.[0-9]*.json' -print)"
  [ -f "${context_file}" ]
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"

  : >"${ERROR_HUB_COMMAND_LOG}"
  run "${repository_root}/deploy/home-dev/preflight.sh" "${image}"
  [ "${status}" -ne 0 ]
  [ -f "${context_file}" ]
  run grep -F 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'sentrybox-check=preflight-integrity' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]

  unset ERROR_HUB_FAKE_SYNTHETIC_CLEANUP_FAIL
  : >"${ERROR_HUB_COMMAND_LOG}"
  run "${repository_root}/deploy/home-dev/preflight.sh" "${image}"
  [ "${status}" -eq 0 ]
  [ ! -e "${context_file}" ]
  cleanup_line="$(grep -n 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  preflight_line="$(grep -n 'sentrybox-check=preflight-integrity' "${ERROR_HUB_COMMAND_LOG}" | cut -d: -f1)"
  [ -n "${cleanup_line}" ]
  [ -n "${preflight_line}" ]
  [ "${cleanup_line}" -lt "${preflight_line}" ]
}

@test "synthetic context is cleaned when prepare commits it before exit failure or TERM" {
  image="ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  for failure_mode in exit term; do
    export ERROR_HUB_FAKE_SYNTHETIC_PREPARE_AFTER_CONTEXT="${failure_mode}"
    : >"${ERROR_HUB_COMMAND_LOG}"

    run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"

    [ "${status}" -ne 0 ]
    run grep -F 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}"
    [ "${status}" -eq 0 ]
    run find "${fixture_root}/var/lib/sentrybox/data" \
      -maxdepth 1 -type f -name 'synthetic-public-check.[0-9]*.json' -print
    [ -z "${output}" ]
  done
}

@test "deploy lock rejects contention before consuming the webhook request" {
  lock="${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  exec 8>"${lock}"
  flock -n 8

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"already in progress"* ]]
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
}

@test "deployment queries canonical main without reading or modifying a checkout" {
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -eq 0 ]
  [ "$(grep '^git ' "${ERROR_HUB_COMMAND_LOG}")" =     'git ls-remote --exit-code https://github.com/pbuchman/sentrybox.git refs/heads/main' ]
  run grep -F -- "--env-file /dev/null --project-directory ${fixture_root}/opt/sentrybox-control/current/deploy/home-dev"     "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "deployment rejects an application SHA other than current canonical main" {
  export ERROR_HUB_FAKE_MAIN_SHA='dddddddddddddddddddddddddddddddddddddddd'
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"is not the current canonical main commit"* ]]
  run grep -F ' pull ' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "deploy rejects wrong webhook identity and removes the claimed request" {
  printf '%s\n' \
    "{\"version\":1,\"repository\":\"attacker/repository\",\"workflow\":\"Release SentryBox Image\",\"headSha\":\"${ERROR_HUB_EXPECTED_SHA}\"}" \
    >"${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json"

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -name 'deploy-request.processing.*' -print
  [ -z "${output}" ]
  run grep '^docker pull ' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "deploy checks 15 GiB free space before pulling the release image" {
  export ERROR_HUB_FAKE_AVAILABLE_KIB=15728639

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"15 GiB"* ]]
  run grep '^docker ERROR_HUB_IMAGE= pull ' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
}

@test "deploy claims and removes a request with invalid file metadata" {
  chmod 0644 "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json"

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -name 'deploy-request.processing.*' -print
  [ -z "${output}" ]
}

@test "terminated deployment removes its claimed request and reports signal failure" {
  export ERROR_HUB_FAKE_BLOCK_FETCH=1
  run bash -c '
    "$1" & deploy_pid=$!
    for _ in $(seq 1 200); do
      [ -f "$2" ] && break
      sleep 0.01
    done
    [ -f "$2" ] || { kill -TERM "${deploy_pid}"; wait "${deploy_pid}"; exit 1; }
    kill -TERM "${deploy_pid}"
    wait "${deploy_pid}"
  ' _ "${repository_root}/deploy/home-dev/deploy.sh" \
    "${fixture_root}/fake-state/fetch-blocked"

  [ "${status}" -eq 143 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -name 'deploy-request.processing.*' -print
  [ -z "${output}" ]
}

@test "failed readiness checks the live database before restarting the previous digest" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_READINESS_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  first_previous="$(grep -n 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaa.* compose .* up -d' "${ERROR_HUB_COMMAND_LOG}" | head -1 | cut -d: -f1)"
  first_integrity="$(grep -n 'rollback-integrity' "${ERROR_HUB_COMMAND_LOG}" | head -1 | cut -d: -f1)"
  [ -n "${first_previous}" ]
  [ -n "${first_integrity}" ]
  [ "${first_integrity}" -lt "${first_previous}" ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  grep -Fx 'ERROR_HUB_DEPLOYED_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  run grep -F 'respond "temporarily unavailable" 503' \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "${status}" -ne 0 ]
}

write_optional_provision_fixture_files() {
  printf 'synthetic-only\n' >"${fixture_root}/var/lib/sentrybox/project-provision"
  chown 1000:1000 "${fixture_root}/var/lib/sentrybox/project-provision"
  chmod 0600 "${fixture_root}/var/lib/sentrybox/project-provision"
  cp "${repository_root}/deploy/home-dev/compose.provision.yaml" \
    "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/compose.provision.yaml"
}

enable_optional_provision_fixture() {
  local control="${fixture_root}/opt/sentrybox-control"
  local committed_sha='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  local committed_index='sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  mkdir -p "${control}/releases"
  mv "${control}/current" "${control}/releases/${committed_sha}"
  ln -s "releases/${committed_sha}" "${control}/current"
  cp "${repository_root}/deploy/home-dev/rollout-pin.sh" "${control}/current/deploy/home-dev/rollout-pin.sh"
  printf 'enabled-v9 %s %s\n' "${committed_sha}" "${committed_index}" \
    >"${fixture_root}/var/lib/sentrybox-deploy/runtime-project-provision-enabled"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/runtime-project-provision-enabled"
  write_optional_provision_fixture_files
}

setup_fenced_previous() {
  enable_optional_provision_fixture
  write_runtime_state
  printf 'live-with-newer-event\n' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  digest="$(sha256sum "${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/config.example.json")"
  printf 'ready %s' "${digest%% *}" >"${ERROR_HUB_FAKE_STATE}/provision"
  export ERROR_HUB_FAKE_READINESS_FAIL=1
}

@test "automatic rollback reuses the parent pause for the compatible old image without rewinding" {
  setup_fenced_previous
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [ "$(cat "${ERROR_HUB_FAKE_STATE}/provision")" = "ready ${digest%% *}" ]
  [ "$(grep -c 'sentrybox-check=provision-pause' "${ERROR_HUB_COMMAND_LOG}")" -eq 1 ]
  grep -F 'project-provision-control.mjs reopen' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -F 'rollback-restore' "${ERROR_HUB_COMMAND_LOG}"
  grep -Fx 'live-with-newer-event' "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
}

@test "automatic rollback rejects incompatible schema after pause and does not rewind or reopen" {
  setup_fenced_previous
  export ERROR_HUB_FAKE_INTEGRITY_FAIL=1
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  grep -E '^paused [0-9a-f]{64} [0-9a-f-]{36}$' "${ERROR_HUB_FAKE_STATE}/provision"
  ! grep -E 'rollback-restore|project-provision-control.mjs reopen' "${ERROR_HUB_COMMAND_LOG}"
  grep -Fx 'live-with-newer-event' "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
}

@test "automatic rollback refuses a supplied pause without its inherited deploy lock" {
  setup_fenced_previous
  printf 'paused %s %s' "${digest%% *}" "11000000-0000-4000-8000-000000000001" >"${ERROR_HUB_FAKE_STATE}/provision"
  run "${repository_root}/deploy/home-dev/rollback.sh" --automatic bogus     'ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'     "${ERROR_HUB_PRIVATE_ORIGIN}" "${digest%% *}" "11000000-0000-4000-8000-000000000001"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *'requires the active deploy lock'* ]]
  ! grep -E 'rollback-restore|project-provision-control.mjs reopen' "${ERROR_HUB_COMMAND_LOG}"
}

@test "automatic rollback retries the complete reconciliation after a transient previous-image start failure" {
  previous_sha='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  write_runtime_state \
    'ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${previous_sha}"
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_READINESS_FAIL=1
  export ERROR_HUB_FAKE_PREVIOUS_UP_FAILS=2

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${previous_sha}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 4 ]
  run grep -F \
    'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa compose' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "automatic rollback stops the failed candidate and preserves prior state after persistent previous-image start failure" {
  previous_sha='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_image='ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  write_runtime_state \
    'ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${previous_sha}"
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_READINESS_FAIL=1
  export ERROR_HUB_FAKE_PREVIOUS_UP_FAILS=5

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *'Automatic rollback reconciliation failed; the failed candidate was stopped'* ]]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${previous_sha}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 5 ]
  run grep -F \
    "ERROR_HUB_IMAGE=${candidate_image} compose --env-file /dev/null --project-directory ${fixture_root}/opt/sentrybox-control/current/deploy/home-dev --file ${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/compose.yaml stop --timeout 30 sentrybox" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'respond "temporarily unavailable" 503' \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "${status}" -eq 0 ]
  run "${repository_root}/deploy/home-dev/deploy.sh" --reconcile-route
  [ "${status}" -eq 0 ]
  last_reload="$(cat "${fixture_root}/fake-state/caddy-reload-count")"
  grep -F 'header Retry-After "120"' "${fixture_root}/fake-state/caddy-reload-${last_reload}.caddy"
  grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/fake-state/caddy-reload-${last_reload}.caddy"
}

@test "deploy rollback and direct rollback retain live secret references outside image state" {
  live_refs='CODE_AGENT_HMAC_DEV,CODE_AGENT_HMAC_PROD'
  printf 'ERROR_HUB_REQUIRED_SECRET_REFERENCES=%s\n' "${live_refs}" \
    >"${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/runtime.env"
  write_runtime_state
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_READINESS_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(grep -c "docker RUNTIME_REFS=${live_refs} compose .* up -d --wait --remove-orphans" "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  [ "$(wc -l <"${fixture_root}/var/lib/sentrybox-deploy/current.env" | tr -d ' ')" -eq 3 ]
  run grep -F 'ERROR_HUB_REQUIRED_SECRET_REFERENCES' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "${status}" -ne 0 ]

  unset ERROR_HUB_FAKE_READINESS_FAIL
  run "${repository_root}/deploy/home-dev/rollback.sh"

  [ "${status}" -eq 0 ]
  [ "$(grep -c "docker RUNTIME_REFS=${live_refs} compose .* up -d --wait --remove-orphans" "${ERROR_HUB_COMMAND_LOG}")" -eq 3 ]
  [ "$(wc -l <"${fixture_root}/var/lib/sentrybox-deploy/previous.env" | tr -d ' ')" -eq 3 ]
}

@test "rollback keeps a healthy database and refuses automatic rewind on an incompatible verdict" {
  write_runtime_state
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  live="${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  backup="${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  /usr/bin/python3 - "${live}" "${backup}" <<'PYTHON'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("create table events(id text primary key)")
    db.execute("insert into events values ('original')")
    db.commit()
    with sqlite3.connect(sys.argv[2]) as snapshot:
        db.backup(snapshot)
    db.execute("insert into events values ('post-snapshot-event')")
PYTHON
  read_events() {
    /usr/bin/python3 -c 'import sqlite3,sys; print(",".join(r[0] for r in sqlite3.connect(sys.argv[1]).execute("select id from events order by id")))' "${live}"
  }
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -eq 0 ]
  [ "$(read_events)" = 'original,post-snapshot-event' ]
  export ERROR_HUB_FAKE_PROBE_FAIL=1
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [ "$(read_events)" = 'original,post-snapshot-event' ]
  unset ERROR_HUB_FAKE_PROBE_FAIL
  export ERROR_HUB_FAKE_INTEGRITY_FAIL=1 ERROR_HUB_FAKE_CHECKPOINT_FAIL=1
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [ "$(read_events)" = 'original,post-snapshot-event' ]
  ! grep -q ' stop --timeout 30 sentrybox' "${ERROR_HUB_COMMAND_LOG}"
  unset ERROR_HUB_FAKE_CHECKPOINT_FAIL
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"Live data was preserved"* ]]
  [ "$(read_events)" = 'original,post-snapshot-event' ]
  ! grep -Eq 'rollback-restore|validate-checkpoint| stop --timeout 30 sentrybox' "${ERROR_HUB_COMMAND_LOG}"
}

@test "credential drift after preflight leaves the running image and intake untouched" {
  write_runtime_state
  export ERROR_HUB_FAKE_AUTH_DRIFT=1
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [ "$(grep -c 'sentrybox-check=auth-config' "${ERROR_HUB_COMMAND_LOG}")" = 2 ]
  ! grep -E ' up -d | stop --timeout|rollback-restore' "${ERROR_HUB_COMMAND_LOG}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending" ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
}

@test "rollback rejects unauthenticated images before touching live intake or provisioning" {
  write_runtime_state
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  export ERROR_HUB_FAKE_LEGACY_AUTH=1
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  grep -F 'sentrybox-check=auth-config' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E 'provision-pause| up -d | stop --timeout|rollback-restore' "${ERROR_HUB_COMMAND_LOG}"
}

@test "intake-only recovery requires a pending failed switch and an idle compatible database" {
  write_runtime_state
  recovery="${repository_root}/deploy/home-dev/rollback.sh"
  printf 'fixture' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  run "${recovery}" --intake-only
  [ "${status}" -ne 0 ]
  touch "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending"
  export ERROR_HUB_FAKE_PORTS_BUSY=1
  run "${recovery}" --intake-only
  [ "${status}" -ne 0 ]
  unset ERROR_HUB_FAKE_PORTS_BUSY
  export ERROR_HUB_FAKE_RECOVERY_SCHEMA_FAIL=1
  run "${recovery}" --intake-only
  [ "${status}" -ne 0 ]
  grep -F 'sentrybox-check=intake-recovery-schema' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E 'run --detach| stop | up -d |rollback-restore' "${ERROR_HUB_COMMAND_LOG}"
}

@test "explicit intake-only recovery publishes only public ingestion and never reopens private services" {
  write_runtime_state
  printf 'fixture' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  touch "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending"
  before="$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")"
  export ERROR_HUB_FAKE_LEGACY_AUTH=1
  run "${repository_root}/deploy/home-dev/rollback.sh" --intake-only
  [ "${status}" -eq 0 ]
  launch="$(grep -F -- '--name sentrybox-intake-recovery' "${ERROR_HUB_COMMAND_LOG}")"
  [[ "${launch}" == *"--publish 127.0.0.1:8140:8080 "* ]]
  [[ "${launch}" == *"--env ERROR_HUB_PRIVATE_HOST=127.0.0.1 "* ]]
  [[ "${launch}" != *"ERROR_HUB_WORKER_PORT="* && "${launch}" != *"--publish "*"--publish "* ]]
  [[ "${launch}" != *"/sessions"* && "${launch}" != *"/auth"* && "${launch}" != *"project-provision"* ]]
  ! grep -E ' up -d |rollback-restore|provision-pause|control.mjs reopen|AUTH_MODE=local' "${ERROR_HUB_COMMAND_LOG}"
  grep -F 'synthetic-verify' "${ERROR_HUB_COMMAND_LOG}"
  [ "${before}" = "$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")" ]
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending" ]
}

@test "stopping isolated intake refuses a paused transition after a failed upgrade with initialized provisioning" {
  setup_fenced_previous
  # The authenticated candidate fails. The pre-auth image cannot be restored by normal rollback.
  export ERROR_HUB_FAKE_LEGACY_PREVIOUS=1
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  grep -F 'Automatic rollback reconciliation failed' <<<"${output}"
  grep -E '^paused [0-9a-f]{64} [0-9a-f-]{36}$' "${ERROR_HUB_FAKE_STATE}/provision"
  paused="$(cat "${ERROR_HUB_FAKE_STATE}/provision")"
  unset ERROR_HUB_FAKE_READINESS_FAIL
  recovery="${repository_root}/deploy/home-dev/rollback.sh"
  run "${recovery}" --intake-only
  [ "${status}" -eq 0 ]
  : >"${ERROR_HUB_COMMAND_LOG}"
  run "${recovery}" --stop-intake
  [ "${status}" -eq 1 ]
  [[ "${output}" == *'separately reviewed forward recovery'* ]]
  grep -F 'sentrybox-check=provision-inspect' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E ' stop | up -d |control.mjs reopen|provision-pause|caddy reload' "${ERROR_HUB_COMMAND_LOG}"
  [ "$(cat "${ERROR_HUB_FAKE_STATE}/provision")" = "${paused}" ]
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending" ]
  grep -Fx 'live-with-newer-event' "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
}

@test "stopping isolated intake checks the pending marker and the exact recovery container before a normal unfenced release" {
  write_runtime_state
  recovery="${repository_root}/deploy/home-dev/rollback.sh"
  printf 'fixture' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  run "${recovery}" --stop-intake
  [ "${status}" -ne 0 ]
  touch "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending"
  export ERROR_HUB_FAKE_INTAKE_STATUS='running unknown'
  run "${recovery}" --stop-intake
  [ "${status}" -ne 0 ]
  ! grep -F ' stop ' "${ERROR_HUB_COMMAND_LOG}"
  unset ERROR_HUB_FAKE_INTAKE_STATUS
  run "${recovery}" --stop-intake
  [ "${status}" -eq 0 ]
  grep -F " stop --time 30 $(printf '%064d' 7)" "${ERROR_HUB_COMMAND_LOG}"
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending" ]
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -eq 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending" ]
}

@test "preflight rejects loose or malformed credentials before application replacement" {
  image="ghcr.io/pbuchman/sentrybox@sha256:$(printf 'a%.0s' $(seq 1 64))"
  header="${fixture_root}/etc/sentrybox/probes/probe-operator.header"
  chmod 0644 "${header}"
  run "${repository_root}/deploy/home-dev/preflight.sh" "${image}"
  [ "${status}" -ne 0 ]
  chmod 0600 "${header}"
  printf 'Injected: bad\n' >>"${header}"
  run "${repository_root}/deploy/home-dev/preflight.sh" "${image}"
  [ "${status}" -ne 0 ]
  ! grep -F 'sentrybox-check=auth-config' "${ERROR_HUB_COMMAND_LOG}"
}

@test "release checks reject private listeners with anonymous readiness" {
  image="ghcr.io/pbuchman/sentrybox@sha256:$(printf 'a%.0s' $(seq 1 64))"
  export ERROR_HUB_ANONYMOUS_STATUS=200
  run bash -c ". '${repository_root}/deploy/home-dev/common.sh'; error_hub_health_checks '${ERROR_HUB_PRIVATE_ORIGIN}' '${image}'"
  [ "${status}" -ne 0 ]
  ! grep -F '.header' "${ERROR_HUB_COMMAND_LOG}"
}

@test "operator rollback uses the locally recorded previous release and the protected Compose" {
  previous_sha='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_sha='cccccccccccccccccccccccccccccccccccccccc'
  previous_image='ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_image='ghcr.io/pbuchman/sentrybox@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
  write_runtime_state "${previous_image}" "${previous_sha}"
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  write_runtime_state "${candidate_image}" "${candidate_sha}"

  run "${repository_root}/deploy/home-dev/rollback.sh"

  [ "${status}" -eq 0 ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${previous_sha}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  run grep '^git ' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  run grep -F "ERROR_HUB_IMAGE=${previous_image} compose" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "rollback refuses unprotected previous digest state" {
  write_runtime_state
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env"     "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  chmod 0666 "${fixture_root}/var/lib/sentrybox-deploy/previous.env"

  run "${repository_root}/deploy/home-dev/rollback.sh"

  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]
}

@test "rollback restores the previously deployed runtime when the target runtime cannot start" {
  previous_sha='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_sha='cccccccccccccccccccccccccccccccccccccccc'
  previous_image='ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_image='ghcr.io/pbuchman/sentrybox@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
  write_runtime_state "${previous_image}" "${previous_sha}"
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  write_runtime_state "${candidate_image}" "${candidate_sha}"
  export ERROR_HUB_FAKE_UP_FAIL=1

  run "${repository_root}/deploy/home-dev/rollback.sh"

  [ "${status}" -ne 0 ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${candidate_sha}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  run grep -F "ERROR_HUB_IMAGE=${candidate_image} compose" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "rollback restores the original runtime and state after previous health failure" {
  previous_sha='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_sha='cccccccccccccccccccccccccccccccccccccccc'
  previous_image='ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  candidate_image='ghcr.io/pbuchman/sentrybox@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
  write_runtime_state "${previous_image}" "${previous_sha}"
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  write_runtime_state "${candidate_image}" "${candidate_sha}"
  export ERROR_HUB_FAKE_READINESS_FAIL=1

  run "${repository_root}/deploy/home-dev/rollback.sh"

  [ "${status}" -ne 0 ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${candidate_sha}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  previous_restart_line="$(
    grep -n "ERROR_HUB_IMAGE=${previous_image} compose" \
      "${ERROR_HUB_COMMAND_LOG}" | head -1 | cut -d: -f1
  )"
  original_restart_line="$(
    grep -n "ERROR_HUB_IMAGE=${candidate_image} compose" \
      "${ERROR_HUB_COMMAND_LOG}" | tail -1 | cut -d: -f1
  )"
  [ -n "${previous_restart_line}" ]
  [ -n "${original_restart_line}" ]
  [ "${previous_restart_line}" -lt "${original_restart_line}" ]
}

@test "direct rollback rejects unsafe persistent runtime reference metadata" {
  write_runtime_state
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  runtime_env="${fixture_root}/var/lib/sentrybox-deploy/runtime.env"

  chmod 0644 "${runtime_env}"
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]

  chmod 0600 "${runtime_env}"
  mv "${runtime_env}" "${runtime_env}.real"
  ln -s "${runtime_env}.real" "${runtime_env}"
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]
}

@test "direct rollback rejects permissive or multiply linked deployment state" {
  write_runtime_state
  cp "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"

  chmod 0644 "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"Deployment state must be root-owned, mode 0600, and singly linked"* ]]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]

  rm "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  ln "${fixture_root}/var/lib/sentrybox-deploy/current.env" \
    "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"Deployment state must be root-owned, mode 0600, and singly linked"* ]]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]
}

@test "predeploy backup uses SQLite online backup and removes unknown snapshots" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  printf 'stale\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/old.sqlite"

  run "${repository_root}/deploy/home-dev/backup.sh" predeploy \
    "ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

  [ "${status}" -eq 0 ]
  [ -s "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite" ]
  [ ! -e "${fixture_root}/var/lib/sentrybox/backups/old.sqlite" ]
  [ "$(find "${fixture_root}/var/lib/sentrybox/backups" -maxdepth 1 -name '*.sqlite' | wc -l | tr -d ' ')" -eq 1 ]
  run grep -F 'online-backup' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -E '(^| )cp .*/data/error-hub.sqlite' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "scheduled backup re-scrubs the retained snapshot before reporting the missing target" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -eq 0 ]
  [[ "${output}" == *"Retained snapshot scrub passed"* ]]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite")" = 'predeploy-good' ]
  [ ! -e "${fixture_root}/var/lib/sentrybox/backups/scheduled.sqlite" ]
  run grep -F 'retained-finalize' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F -- '--user 1000:1000' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  [ "$(stat -c '%u:%g' "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite")" = '0:0' ]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  [ "$(stat -c '%a:%u:%g:%h' "${backup_state}")" = '600:0:0:1' ]
  grep -Fx 'EXTERNAL_STATUS=disabled_degraded' "${backup_state}"
  grep -Fx 'EXTERNAL_REASON=no_external_target' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_STATUS=success' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=none' "${backup_state}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/backup.success" ]
  run grep -F "src=${fixture_root}/var/lib/sentrybox/backups/.retained-finalize,dst=/retained" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F "src=${fixture_root}/var/lib/sentrybox/backups,dst=/retained" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "scheduled backup without a retained snapshot still reports external backup degraded" {
  write_runtime_state

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"disabled/degraded"* ]]
  [[ "${output}" == *"no retained snapshot"* ]]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'EXTERNAL_STATUS=disabled_degraded' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_STATUS=failure' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=retained_snapshot_invalid' "${backup_state}"
}

@test "scheduled backup does not scrub the rollback snapshot while deployment holds the lock" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  exec 8>"${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  flock -n 8

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  flock -u 8
  exec 8>&-
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"disabled/degraded"* ]]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite")" = 'predeploy-good' ]
  run grep -F 'retained-finalize' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'LOCAL_SCRUB_STATUS=failure' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=lock_unavailable' "${backup_state}"
}

@test "scheduled backup recovers a validated retained-finalize staging tree after interruption" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_RETAINED_CRASH=1

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -ne 0 ]
  staging="${fixture_root}/var/lib/sentrybox/backups/.retained-finalize"
  [ -d "${staging}" ]
  [ -f "${staging}/.retained.sqlite.COPY000" ]

  unset ERROR_HUB_FAKE_RETAINED_CRASH
  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -eq 0 ]
  [[ "${output}" == *"Retained snapshot scrub passed"* ]]
  [ ! -e "${staging}" ]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'LOCAL_SCRUB_STATUS=success' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=none' "${backup_state}"
}

@test "scheduled backup recovers exactly an empty root-owned retained-finalize directory left before ownership transfer" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  staging="${fixture_root}/var/lib/sentrybox/backups/.retained-finalize"
  install -d -o 0 -g 0 -m 0700 "${staging}"
  printf 'preserve-me\n' >"${staging}/unexpected"
  chmod 0600 "${staging}/unexpected"

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"unsafe retained-finalize staging"* ]]
  [ "$(cat "${staging}/unexpected")" = preserve-me ]

  rm "${staging}/unexpected"
  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -eq 0 ]
  [[ "${output}" == *"Retained snapshot scrub passed"* ]]
  [ ! -e "${staging}" ]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'LOCAL_SCRUB_STATUS=success' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=none' "${backup_state}"
}

@test "scheduled backup refuses an unsafe retained-finalize staging tree without deleting it" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  staging="${fixture_root}/var/lib/sentrybox/backups/.retained-finalize"
  install -d -o 1000 -g 1000 -m 0700 "${staging}"
  printf 'preserve-me\n' >"${staging}/unexpected"
  chown 1000:1000 "${staging}/unexpected"
  chmod 0600 "${staging}/unexpected"

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"unsafe retained-finalize staging"* ]]
  [ "$(cat "${staging}/unexpected")" = preserve-me ]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'LOCAL_SCRUB_STATUS=failure' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=retained_scrub_failed' "${backup_state}"
}

@test "scheduled backup reports retained-finalize staging cleanup failure" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_RETAINED_CLEANUP_FAIL=1

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"staging cleanup failed"* ]]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'LOCAL_SCRUB_STATUS=failure' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=retained_scrub_failed' "${backup_state}"
}

@test "scheduled backup records a retained snapshot scrub failure" {
  write_runtime_state
  printf 'corrupt-retained-snapshot\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_RETAINED_FAIL=1

  run "${repository_root}/deploy/home-dev/backup.sh" scheduled

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"retained snapshot scrub failed"* ]]
  backup_state="${fixture_root}/var/lib/sentrybox-deploy/backup.state"
  grep -Fx 'EXTERNAL_STATUS=disabled_degraded' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_STATUS=failure' "${backup_state}"
  grep -Fx 'LOCAL_SCRUB_REASON=retained_scrub_failed' "${backup_state}"
}

@test "restore test validates a private copy with the current runtime and never mounts live data" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  [ "${status}" -eq 0 ]
  [ "$(cat "${fixture_root}/fake-state/restore-copy")" = 'predeploy-good' ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite")" = 'live-database' ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite")" = 'predeploy-good' ]
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/restore-test.success" ]
  [ "$(stat -c '%a:%u:%g:%h' "${fixture_root}/var/lib/sentrybox-deploy/restore-test.success")" = '600:0:0:1' ]
  run grep -F 'ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'dst=/restore' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'restore-test' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F -- '--network none' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -E '(dst=/data|services/sentrybox/data|--env-file|/run/secrets)' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -maxdepth 1 \
    -type d -name 'restore-test.*' -print
  [ "${status}" -eq 0 ]
  [ -z "${output}" ]
}

@test "restore test does not capture state or backup while deployment owns the lock" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  exec 8>"${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  flock -n 8

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  flock -u 8
  exec 8>&-
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"deployment or backup is active"* ]]
  run grep -F ' restore-test' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "failed restore test cleans its private copy without changing live data or the backup" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_RESTORE_FAIL=1

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite")" = 'live-database' ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite")" = 'predeploy-good' ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -maxdepth 1 \
    -type d -name 'restore-test.*' -print
  [ "${status}" -eq 0 ]
  [ -z "${output}" ]
}

@test "restore test removes an unexpected bounded artifact and its named container" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_RESTORE_EXTRA=1

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  [ "${status}" -eq 0 ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -maxdepth 1 \
    -type d -name 'restore-test.*' -print
  [ "${status}" -eq 0 ]
  [ -z "${output}" ]
  run grep -E 'docker ERROR_HUB_IMAGE=.* rm --force sentrybox-restore-test-' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "restore test reports container cleanup failure instead of claiming success" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  marker="${fixture_root}/var/lib/sentrybox-deploy/restore-test.success"
  printf 'previous-validation\n' >"${marker}"
  chmod 0600 "${marker}"
  marker_before="$(stat -c '%i:%Y:%s' "${marker}"):$(sha256sum "${marker}" | cut -d' ' -f1)"
  export ERROR_HUB_FAKE_RESTORE_CLEANUP_FAIL=1

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"container cleanup failed"* ]]
  [ "$(stat -c '%i:%Y:%s' "${marker}"):$(sha256sum "${marker}" | cut -d' ' -f1)" = \
    "${marker_before}" ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -maxdepth 1 \
    -type d -name 'restore-test.*' -print
  [ "${status}" -eq 0 ]
  [ -z "${output}" ]
}

@test "restore test leaves the existing success marker unchanged when temporary-tree cleanup fails" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  marker="${fixture_root}/var/lib/sentrybox-deploy/restore-test.success"
  printf 'previous-validation\n' >"${marker}"
  chmod 0600 "${marker}"
  marker_before="$(stat -c '%i:%Y:%s' "${marker}"):$(sha256sum "${marker}" | cut -d' ' -f1)"
  export ERROR_HUB_FAKE_RESTORE_TREE_CLEANUP_FAIL=1

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"temporary-tree cleanup failed"* ]]
  [ "$(stat -c '%i:%Y:%s' "${marker}"):$(sha256sum "${marker}" | cut -d' ' -f1)" = \
    "${marker_before}" ]
}

@test "restore test preserves the 15 GiB host reserve before copying the snapshot" {
  write_runtime_state
  printf 'predeploy-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_AVAILABLE_KIB=$((15 * 1024 * 1024))

  run "${repository_root}/deploy/home-dev/restore-test.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"15 GiB"* ]]
  run grep -F ' restore-test' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "retained-finalize failure keeps the full backup and rolls the deployment back" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_RETAINED_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/failed-release/predeploy.sqlite")" = 'consistent-backup' ]
  run grep -F 'retained-finalize' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  run grep -F 'ERROR_HUB_DEPLOYED_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "${status}" -eq 0 ]
}

@test "first deployment finalize failure removes the uncommitted current state" {
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_RETAINED_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/current.env" ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/failed-release/predeploy.sqlite")" = 'consistent-backup' ]
}

@test "oversized backup is rejected without replacing the last known-good snapshot" {
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  printf 'last-known-good\n' \
    >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  export ERROR_HUB_FAKE_BACKUP_OVERSIZE=1

  run "${repository_root}/deploy/home-dev/backup.sh" predeploy \
    "ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"5 GiB"* ]]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite")" = 'last-known-good' ]
  run find "${fixture_root}/var/lib/sentrybox/backups" -name '*.tmp' -print
  [ -z "${output}" ]
}

@test "backup failure aborts deployment before the new image starts and normal Caddy is restored" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_BACKUP_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]
  run grep -F 'reverse_proxy 127.0.0.1:8140' \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "${status}" -eq 0 ]
  run grep -F 'systemctl reload caddy' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "migration probe validates the migrated candidate and the previous runtime checkpoint" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_COMPAT_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ ! -e "${fixture_root}/fake-state/compose-up-count" ]
  run grep -F 'compatibility-new' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'compatibility-previous' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  [ "$(grep -c -- '--network none.*--cap-drop ALL.*--security-opt no-new-privileges:true.*compatibility-' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  run grep -E 'src=.*/var/lib/sentrybox-deploy/migration-probe\.[^,]+,dst=/probe' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F "src=${fixture_root}/var/lib/sentrybox-deploy,dst=/probe" \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  run find "${fixture_root}/var/lib/sentrybox-deploy" -maxdepth 1 \
    -type d -name 'migration-probe.*' -print
  [ "${status}" -eq 0 ]
  [ -z "${output}" ]
}

@test "successful deployment consumes one request and records only the immutable resolved digest" {
  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -eq 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  run grep -F 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "${status}" -eq 0 ]
  run grep -F 'compose --env-file /dev/null --project-directory' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  [[ "${output}" == *"up -d --wait --remove-orphans"* ]]
}

@test "deployment proves public HTTPS OPTIONS and envelope POST after normal Caddy is restored" {
  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -eq 0 ]
  normal_reload_line="$(grep -n '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}" | sed -n '2p' | cut -d: -f1)"
  public_options_line="$(grep -n -F 'curl --fail --silent --show-error --connect-timeout 2 --max-time 10 --request OPTIONS' "${ERROR_HUB_COMMAND_LOG}" \
    | grep -F 'https://errors.intexuraos.cloud/api/1/envelope/' | cut -d: -f1)"
  public_post_line="$(grep -n -F 'curl --fail --silent --show-error --connect-timeout 2 --max-time 10 --request POST' "${ERROR_HUB_COMMAND_LOG}" \
    | grep -F 'https://errors.intexuraos.cloud/api/1/envelope/' | cut -d: -f1)"
  [ -n "${normal_reload_line}" ]
  [ -n "${public_options_line}" ]
  [ -n "${public_post_line}" ]
  [ "${normal_reload_line}" -lt "${public_options_line}" ]
  [ "${public_options_line}" -lt "${public_post_line}" ]
  [ "$(grep -c 'synthetic-prepare' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  [ "$(grep -c 'synthetic-verify' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  [ "$(grep -c 'synthetic-cleanup' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
}

@test "broken public HTTPS OPTIONS fails deployment after local ingest succeeds" {
  write_runtime_state
  export ERROR_HUB_FAKE_PUBLIC_OPTIONS_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  run grep -F 'http://127.0.0.1:8140/api/1/envelope/' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'https://errors.intexuraos.cloud/api/1/envelope/' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "${status}" -eq 0 ]
}

@test "broken public HTTPS envelope POST fails deployment after local ingest succeeds" {
  write_runtime_state
  export ERROR_HUB_FAKE_PUBLIC_POST_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  run grep -F 'http://127.0.0.1:8140/api/1/envelope/' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  run grep -F -- '--request POST' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
  [[ "${output}" == *'https://errors.intexuraos.cloud/api/1/envelope/'* ]]
  run grep -F 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "${status}" -eq 0 ]
}

@test "failed normal Caddy restore rolls back before committing the new deployment state" {
  write_runtime_state
  export ERROR_HUB_FAKE_CADDY_RESTORE_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  run grep -F 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ "${status}" -eq 0 ]
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
}

@test "failed current state commit restores the previously committed digest" {
  write_runtime_state
  printf 'live-database\n' \
    >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_STATE_WRITE_FAIL=1

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  run grep -F ' stop --timeout 30 sentrybox' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
  rollback_line="$(grep -n 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaa.*compose .* up -d --wait --remove-orphans' "${ERROR_HUB_COMMAND_LOG}" | tail -1 | cut -d: -f1)"
  [ -n "${rollback_line}" ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_FAKE_HEAD_SHA}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  run find "${fixture_root}/var/lib/sentrybox-deploy" -name 'current.env.tmp.*' -print
  [ -z "${output}" ]
  [ "$(cat "${fixture_root}/var/lib/sentrybox/backups/failed-release/predeploy.sqlite")" = 'consistent-backup' ]
  run grep -F 'retained-finalize' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "termination after runtime switch restores the previously committed digest" {
  write_runtime_state
  export ERROR_HUB_FAKE_READINESS_BLOCK=1

  run bash -c '
    "$1" & deploy_pid=$!
    for _ in $(seq 1 200); do
      [ -f "$2" ] && break
      sleep 0.01
    done
    [ -f "$2" ] || { kill -TERM "${deploy_pid}"; wait "${deploy_pid}"; exit 1; }
    kill -TERM "${deploy_pid}"
    wait "${deploy_pid}"
  ' _ "${repository_root}/deploy/home-dev/deploy.sh" \
    "${fixture_root}/fake-state/readiness-blocked"

  [ "${status}" -eq 143 ]
  [ "$(cat "${fixture_root}/fake-state/compose-up-count")" -eq 2 ]
  rollback_line="$(grep -n 'ERROR_HUB_IMAGE=ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaa.*compose .* up -d --wait --remove-orphans' "${ERROR_HUB_COMMAND_LOG}" | tail -1 | cut -d: -f1)"
  [ -n "${rollback_line}" ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_FAKE_HEAD_SHA}" \
    "${fixture_root}/var/lib/sentrybox-deploy/current.env"
}

@test "installed systemd units use fixed scripts, state, timers, and no webhook Docker access" {
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]

  deploy_unit="${fixture_root}/etc/systemd/system/sentrybox-deploy.service"
  runtime_unit="${fixture_root}/etc/systemd/system/sentrybox.service"
  backup_timer="${fixture_root}/etc/systemd/system/sentrybox-backup.timer"
  monitor_timer="${fixture_root}/etc/systemd/system/sentrybox-monitor.timer"
  monitor_unit="${fixture_root}/etc/systemd/system/sentrybox-monitor.service"
  restore_timer="${fixture_root}/etc/systemd/system/sentrybox-restore-test.timer"
  restore_unit="${fixture_root}/etc/systemd/system/sentrybox-restore-test.service"
  run grep -F 'StateDirectory=sentrybox-deploy' "${deploy_unit}"
  [ "${status}" -eq 0 ]
  run grep -F 'ExecStart=/opt/sentrybox-control/current/deploy/home-dev/deploy.sh' "${deploy_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ExecStopPost=/opt/sentrybox-control/current/deploy/home-dev/deploy.sh --reconcile-route' "${deploy_unit}"
  [ "${status}" -eq 0 ]
  [ "$(grep -c '^ExecStopPost=' "${deploy_unit}")" -eq 1 ]
  run grep -Fx 'Environment=XDG_CONFIG_HOME=/var/lib/sentrybox-deploy/caddy-validation/config' \
    "${deploy_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'Environment=XDG_DATA_HOME=/var/lib/sentrybox-deploy/caddy-validation/data' \
    "${deploy_unit}"
  [ "${status}" -eq 0 ]
  grep -Fx 'TemporaryFileSystem=/var/log/caddy:rw,nosuid,nodev,noexec,mode=0700,size=1M' "${deploy_unit}"
  run grep -F 'WorkingDirectory=/opt/sentrybox-control/current/deploy/home-dev' "${runtime_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ExecStop=/opt/sentrybox-control/current/deploy/home-dev/runtime.sh stop' \
    "${runtime_unit}"
  [ "${status}" -eq 0 ]
  run grep -F 'Persistent=true' "${backup_timer}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ExecStart=/opt/sentrybox-control/current/deploy/home-dev/monitor.sh' \
    "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'StandardOutput=journal' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'StandardError=journal' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'StateDirectory=sentrybox-deploy' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ReadWritePaths=/var/lib/sentrybox-deploy' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'NoNewPrivileges=true' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'CapabilityBoundingSet=' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ProtectSystem=strict' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ProtectHome=tmpfs' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'PrivateTmp=true' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'TimeoutStartSec=30s' "${monitor_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'OnUnitActiveSec=5min' "${monitor_timer}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'RandomizedDelaySec=30s' "${monitor_timer}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'AccuracySec=30s' "${monitor_timer}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'Persistent=true' "${monitor_timer}"
  [ "${status}" -ne 0 ]
  run grep -F 'Persistent=true' "${restore_timer}"
  [ "${status}" -eq 0 ]
  run grep -F 'ConditionFileIsExecutable=/opt/sentrybox-control/current/deploy/home-dev/restore-test.sh' "${restore_unit}"
  [ "${status}" -eq 0 ]
  run grep -F 'ConditionPathIsExecutable=' "${restore_unit}"
  [ "${status}" -ne 0 ]
  run grep -R -E 'deploy-request\.json.*(docker\.sock|/data)|sentrybox-deploy-webhook.*docker\.sock' \
    "${fixture_root}/etc/systemd/system"
  [ "${status}" -ne 0 ]
  run grep -F 'sentrybox-monitor.timer' "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -eq 0 ]
}

@test "deployment webhook runs Node jitless with the protected control release and a separate account" {
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]

  webhook_unit="${fixture_root}/etc/systemd/system/sentrybox-deploy-webhook.service"
  run grep -Fx \
    'ExecStart=/opt/nodejs/current/bin/node --jitless /opt/sentrybox-control/current/deploy/home-dev/deploy-webhook.mjs' \
    "${webhook_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'MemoryMax=128M' "${webhook_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'MemoryDenyWriteExecute=true' "${webhook_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx 'ProtectHome=tmpfs' "${webhook_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx \
    'User=sentrybox-webhook' \
    "${webhook_unit}"
  [ "${status}" -eq 0 ]
  run grep -Fx \
    'SystemCallFilter=@system-service pkey_alloc pkey_free pkey_mprotect' \
    "${webhook_unit}"
  [ "${status}" -eq 0 ]
  run grep '^InaccessiblePaths=' "${webhook_unit}"
  [ "${status}" -eq 0 ]
  [ "${output}" = 'InaccessiblePaths=/var/run/docker.sock /run/dbus/system_bus_socket' ]
}

@test "first-release bootstrap is installed for one-time fixed-source activation" {
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}"
  [ "${status}" -eq 0 ]

  bootstrap_unit="${fixture_root}/etc/systemd/system/sentrybox-deploy-bootstrap.service"
  grep -Fx \
    'ExecStart=/opt/nodejs/current/bin/node --jitless /opt/sentrybox-control/current/deploy/home-dev/bootstrap-release.mjs' \
    "${bootstrap_unit}"
  grep -Fx \
    'ConditionPathExists=/var/lib/sentrybox-deploy/bootstrap-github-token' \
    "${bootstrap_unit}"
  run grep -F 'LoadCredential=' "${bootstrap_unit}"
  [ "${status}" -ne 0 ]
  run grep -E 'systemctl (enable|start).*sentrybox-deploy-bootstrap' \
    "${ERROR_HUB_COMMAND_LOG}"
  [ "${status}" -ne 0 ]
}

@test "deploy installs the versioned maintenance fragment before runtime mutation" {
  maintenance_fragment="${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox-maintenance.caddy"
  cat >"${maintenance_fragment}" <<'EOF'
errors.intexuraos.cloud:80 {
	handle {
		header Retry-After "121"
		respond "fixture maintenance route" 503
	}
}
EOF

  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -eq 0 ]
  cmp "${maintenance_fragment}" \
    "${fixture_root}/fake-state/caddy-reload-1.caddy"
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/fake-state/caddy-reload-2.caddy"
}

@test "maintenance window holds the deploy lock and restores normal routing after command failure" {
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  maintenance_fragment="${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox-maintenance.caddy"
  cat >"${maintenance_fragment}" <<'EOF'
errors.intexuraos.cloud:80 {
	handle {
		header Retry-After "120"
		respond "temporarily unavailable" 503
	}
}
EOF
  probe="${fixture_root}/maintenance-probe.sh"
  cat >"${probe}" <<'EOF'
#!/bin/sh
grep -F 'header Retry-After "120"' \
  "${ERROR_HUB_TEST_ROOT}/etc/caddy/Caddyfile.d/sentrybox.caddy" >/dev/null
exec 8>"${ERROR_HUB_TEST_ROOT}/var/lib/sentrybox-deploy/deployment.lock"
if flock -n 8; then
  printf 'maintenance command did not inherit deploy lock protection\n' >&2
  exit 64
fi
exit 37
EOF
  chmod +x "${probe}"

  run "${repository_root}/deploy/home-dev/maintenance-window.sh" -- "${probe}"

  [ "${status}" -eq 37 ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(grep -c '^caddy validate ' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  [ "$(grep -c '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  maintenance_validate_line="$(grep -n '^caddy validate ' "${ERROR_HUB_COMMAND_LOG}" | sed -n '1p' | cut -d: -f1)"
  maintenance_reload_line="$(grep -n '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}" | sed -n '1p' | cut -d: -f1)"
  normal_validate_line="$(grep -n '^caddy validate ' "${ERROR_HUB_COMMAND_LOG}" | sed -n '2p' | cut -d: -f1)"
  normal_reload_line="$(grep -n '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}" | sed -n '2p' | cut -d: -f1)"
  [ "${maintenance_validate_line}" -lt "${maintenance_reload_line}" ]
  [ "${maintenance_reload_line}" -lt "${normal_validate_line}" ]
  [ "${normal_validate_line}" -lt "${normal_reload_line}" ]
}

@test "maintenance validation failure never reloads the invalid route and still restores normal routing" {
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  maintenance_fragment="${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox-maintenance.caddy"
  cat >"${maintenance_fragment}" <<'EOF'
errors.intexuraos.cloud:80 {
	handle {
		header Retry-After "120"
		respond "temporarily unavailable" 503
	}
}
EOF
  export ERROR_HUB_FAKE_MAINTENANCE_VALIDATE_FAIL=1

  run "${repository_root}/deploy/home-dev/maintenance-window.sh" -- true

  [ "${status}" -ne 0 ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(grep -c '^caddy validate ' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
  [ "$(grep -c '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}")" -eq 1 ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/fake-state/caddy-reload-1.caddy"
}

@test "maintenance window rejects lock contention before changing the live route" {
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  maintenance_fragment="${fixture_root}/opt/sentrybox-control/current/deploy/home-dev/caddy-sentrybox-maintenance.caddy"
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${maintenance_fragment}"
  lock="${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  exec 8>"${lock}"
  flock -n 8

  run "${repository_root}/deploy/home-dev/maintenance-window.sh" -- true

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"already in progress"* ]]
  [ ! -e "${fixture_root}/fake-state/caddy-reload-1.caddy" ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
}

@test "maintenance window terminates a blocking command before restoring routing on TERM" {
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  blocker="${fixture_root}/maintenance-blocker.sh"
  cat >"${blocker}" <<'EOF'
#!/bin/sh
printf '%s\n' "$$" >"${ERROR_HUB_FAKE_STATE}/maintenance-child-pid"
trap 'exit 143' TERM
while :; do
  sleep 0.05
done
EOF
  chmod +x "${blocker}"

  run bash -c '
    wrapper="$1"
    blocker="$2"
    child_file="$3"
    "$wrapper" -- "$blocker" & wrapper_pid=$!
    for _ in $(seq 1 200); do
      [ -s "$child_file" ] && break
      sleep 0.01
    done
    [ -s "$child_file" ] || { kill -TERM "$wrapper_pid"; wait "$wrapper_pid"; exit 90; }
    child_pid="$(cat "$child_file")"
    kill -TERM "$wrapper_pid"
    for _ in $(seq 1 200); do
      kill -0 "$wrapper_pid" 2>/dev/null || break
      sleep 0.01
    done
    if kill -0 "$wrapper_pid" 2>/dev/null; then
      kill -TERM "$child_pid" 2>/dev/null || true
      wait "$wrapper_pid" 2>/dev/null || true
      exit 91
    fi
    wait "$wrapper_pid"
    wrapper_status=$?
    kill -0 "$child_pid" 2>/dev/null && exit 92
    exit "$wrapper_status"
  ' _ "${repository_root}/deploy/home-dev/maintenance-window.sh" \
    "${blocker}" "${fixture_root}/fake-state/maintenance-child-pid"

  [ "${status}" -eq 143 ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(grep -c '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
}

@test "maintenance window lets a command interrupted during stop finish service recovery" {
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  blocker="${fixture_root}/maintenance-delayed-recovery.sh"
  cat >"${blocker}" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$$" >"${ERROR_HUB_FAKE_STATE}/maintenance-child-pid"
service_recovery_required=0
recover_service() {
  exit_status=$?
  trap - EXIT
  if [ "${service_recovery_required}" -eq 1 ]; then
    : >"${ERROR_HUB_FAKE_STATE}/maintenance-recovery-started"
    sleep 5.5
    : >"${ERROR_HUB_FAKE_STATE}/maintenance-recovery-complete"
  fi
  exit "${exit_status}"
}
trap recover_service EXIT
service_recovery_required=1
: >"${ERROR_HUB_FAKE_STATE}/maintenance-stop-started"
sleep 300
EOF
  chmod +x "${blocker}"

  run bash -c '
    wrapper="$1"
    blocker="$2"
    child_file="$3"
    recovery_file="$4"
    stop_file="$5"
    recovery_started_file="$6"
    "$wrapper" -- "$blocker" & wrapper_pid=$!
    for _ in $(seq 1 200); do
      [ -s "$child_file" ] && [ -e "$stop_file" ] && break
      sleep 0.01
    done
    [ -s "$child_file" ] && [ -e "$stop_file" ] \
      || { kill -TERM "$wrapper_pid"; wait "$wrapper_pid"; exit 90; }
    child_pid="$(cat "$child_file")"
    kill -TERM "$wrapper_pid"
    for _ in $(seq 1 200); do
      [ -e "$recovery_started_file" ] && break
      sleep 0.01
    done
    [ -e "$recovery_started_file" ] \
      || { kill -KILL -- "-$child_pid" 2>/dev/null || true; wait "$wrapper_pid"; exit 94; }
    kill -TERM "$wrapper_pid"
    sleep 0.2
    kill -0 "$wrapper_pid" 2>/dev/null || exit 95
    grep -F "temporarily unavailable" \
      "${ERROR_HUB_TEST_ROOT}/etc/caddy/Caddyfile.d/sentrybox.caddy" >/dev/null \
      || exit 96
    for _ in $(seq 1 800); do
      kill -0 "$wrapper_pid" 2>/dev/null || break
      sleep 0.01
    done
    if kill -0 "$wrapper_pid" 2>/dev/null; then
      kill -KILL -- "-$child_pid" 2>/dev/null || true
      wait "$wrapper_pid" 2>/dev/null || true
      exit 91
    fi
    wait "$wrapper_pid"
    wrapper_status=$?
    [ -e "$recovery_file" ] || exit 92
    kill -0 "$child_pid" 2>/dev/null && exit 93
    exit "$wrapper_status"
  ' _ "${repository_root}/deploy/home-dev/maintenance-window.sh" \
    "${blocker}" "${fixture_root}/fake-state/maintenance-child-pid" \
    "${fixture_root}/fake-state/maintenance-recovery-complete" \
    "${fixture_root}/fake-state/maintenance-stop-started" \
    "${fixture_root}/fake-state/maintenance-recovery-started"

  [ "${status}" -eq 143 ]
  cmp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(grep -c '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
}

@test "maintenance window prioritizes a normal-route restoration failure" {
  cp "${repository_root}/deploy/home-dev/caddy-sentrybox.caddy" \
    "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  export ERROR_HUB_FAKE_CADDY_RESTORE_FAIL=1

  run "${repository_root}/deploy/home-dev/maintenance-window.sh" -- \
    sh -c 'exit 37'

  [ "${status}" -eq 70 ]
  [[ "${output}" == *"Normal Caddy routing could not be restored"* ]]
  [ "$(grep -c '^systemctl reload caddy$' "${ERROR_HUB_COMMAND_LOG}")" -eq 2 ]
}

@test "legacy cutover preserves the database and SQLite sidecars through rename" {
  legacy="${fixture_root}/home/pbuchman/services/sentrybox"
  protected="${fixture_root}/var/lib/sentrybox"
  mkdir -p "${legacy}/deploy"
  chmod 0700 "${legacy}" "${legacy}/deploy"
  mv "${protected}/env" "${protected}/data" "${protected}/backups" "${legacy}/"
  chown 1000:1000 "${legacy}/backups"
  printf 'synthetic database\n' >"${legacy}/data/error-hub.sqlite"
  printf 'synthetic sidecar\n' >"${legacy}/data/error-hub.sqlite-wal"
  printf 'synthetic snapshot\n' >"${legacy}/backups/predeploy.sqlite"
  chown 1000:1000 "${legacy}/backups/predeploy.sqlite"
  printf '%064d\n' 0 >"${legacy}/deploy/github-webhook-secret"
  printf 'fixture tunnel token\n' >"${legacy}/deploy/cloudflare-tunnel-token"
  write_runtime_state
  database_inode="$(stat -c '%d:%i' "${legacy}/data/error-hub.sqlite")"
  sidecar_inode="$(stat -c '%d:%i' "${legacy}/data/error-hub.sqlite-wal")"
  state_checksum="$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")"

  export ERROR_HUB_FAKE_SYSTEMD_VERIFY_FAIL=1
  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --migrate --start-webhook

  [ "${status}" -ne 0 ]
  [ -f "${legacy}/deploy/cloudflare-tunnel-token" ]
  cmp -s "${legacy}/deploy/cloudflare-tunnel-token" \
    "${fixture_root}/etc/sentrybox/cloudflare-tunnel-token"
  unset ERROR_HUB_FAKE_SYSTEMD_VERIFY_FAIL

  run "${repository_root}/deploy/home-dev/install.sh" \
    --private-origin "${ERROR_HUB_PRIVATE_ORIGIN}" --migrate --start-webhook

  [ "${status}" -eq 0 ]
  [ "$(stat -c '%d:%i' "${protected}/data/error-hub.sqlite")" = "${database_inode}" ]
  [ "$(stat -c '%d:%i' "${protected}/data/error-hub.sqlite-wal")" = "${sidecar_inode}" ]
  [ "$(cat "${protected}/backups/predeploy.sqlite")" = 'synthetic snapshot' ]
  [ "$(stat -c '%a:%u:%g:%h' "${protected}/backups/predeploy.sqlite")" = '600:0:0:1' ]
  [ "$(stat -c '%a:%u:%g:%h' "${fixture_root}/etc/sentrybox/github-webhook-secret")" = '600:0:0:1' ]
  [ "$(stat -c '%a:%u:%g:%h' "${fixture_root}/etc/sentrybox/cloudflare-tunnel-token")" = '600:0:0:1' ]
  [ "$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")" = "${state_checksum}" ]
  [ ! -e "${legacy}/data" ]
  [ ! -e "${legacy}/env" ]
  [ ! -e "${legacy}/deploy/cloudflare-tunnel-token" ]
  [ ! -e "${legacy}/backups" ]
}


@test "failed C preflight preserves A as B's manual rollback target and checkpoint" {
  write_runtime_state
  printf 'live-database\n' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -eq 0 ]
  state="${fixture_root}/var/lib/sentrybox-deploy/current.env"
  generation="$(sed -n 's/^ERROR_HUB_ROLLBACK_GENERATION=//p' "${state}")"
  checkpoint="${fixture_root}/var/lib/sentrybox/backups/${generation}"
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_FAKE_HEAD_SHA}" "${checkpoint}/previous.env"
  sha256sum "${state}" "${checkpoint}/predeploy.sqlite" >"${fixture_root}/before"
  export ERROR_HUB_EXPECTED_SHA=cccccccccccccccccccccccccccccccccccccccc
  write_valid_request
  export ERROR_HUB_FAKE_TAG_DIGEST=sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
  export ERROR_HUB_FAKE_APPROVED_DIGEST="${ERROR_HUB_FAKE_TAG_DIGEST}"
  export ERROR_HUB_FAKE_RESOLVED_IMAGE="ghcr.io/pbuchman/sentrybox@${ERROR_HUB_FAKE_TAG_DIGEST}"
  export ERROR_HUB_FAKE_PREFLIGHT_FAIL=1
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  sha256sum -c "${fixture_root}/before"
  grep -F "${ERROR_HUB_FAKE_RESOLVED_IMAGE} --input-type=module - runtime-write" "${ERROR_HUB_COMMAND_LOG}"
  unset ERROR_HUB_FAKE_PREFLIGHT_FAIL
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -eq 0 ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_FAKE_HEAD_SHA}" "${state}"
}


@test "a failed restore test records its attempt and preserves the prior successful checkpoint evidence" {
  write_runtime_state
  printf 'synthetic-checkpoint\n' >"${fixture_root}/var/lib/sentrybox/backups/predeploy.sqlite"
  run "${repository_root}/deploy/home-dev/restore-test.sh"
  [ "${status}" -eq 0 ]
  state="${fixture_root}/var/lib/sentrybox-deploy"
  previous="$(cat "${state}/restore-test.success")"
  export ERROR_HUB_FAKE_RESTORE_FAIL=1
  run "${repository_root}/deploy/home-dev/restore-test.sh"
  [ "${status}" -ne 0 ]
  [ "$(cat "${state}/restore-test.success")" = "${previous}" ]
  grep -E "^failure [0-9]+ ${previous##* }$" "${state}/restore-test.attempt"
}

@test "release digest mismatch preserves service state before entering maintenance" {
  write_runtime_state
  export ERROR_HUB_FAKE_TAG_DIGEST='sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *"differs from the approved release digest"* ]]
  grep -q '^ERROR_HUB_DEPLOYED_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa$' "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  ! grep -E 'systemctl reload caddy| compose ' "${ERROR_HUB_COMMAND_LOG}"
}

@test "untrusted branch or failed release approval cannot trigger a pull" {
  export ERROR_HUB_FAKE_APPROVED_BRANCH='unrelated'
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  write_valid_request
  unset ERROR_HUB_FAKE_APPROVED_BRANCH
  export ERROR_HUB_FAKE_APPROVAL_CONCLUSION=failure
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  ! grep -F ' pull ' "${ERROR_HUB_COMMAND_LOG}"
}

commit_candidate_and_repeat_request() {
  write_runtime_state
  printf 'initial database\n' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  "${repository_root}/deploy/home-dev/deploy.sh"
  state="${fixture_root}/var/lib/sentrybox-deploy/current.env"
  checkpoint="${fixture_root}/var/lib/sentrybox/backups/$(sed -n 's/^ERROR_HUB_ROLLBACK_GENERATION=//p' "${state}")"
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_FAKE_HEAD_SHA}" "${checkpoint}/previous.env"
  sha256sum "${state}" "${checkpoint}/previous.env" "${checkpoint}/predeploy.sqlite" >"${fixture_root}/before-repeat"
  : >"${ERROR_HUB_COMMAND_LOG}"
  write_valid_request
}

@test "a second valid request for the running release preserves its original rollback checkpoint" {
  commit_candidate_and_repeat_request
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -eq 0 ]
  sha256sum -c "${fixture_root}/before-repeat"
  grep -F 'api.github.com/repos/pbuchman/sentrybox/actions/runs/' "${ERROR_HUB_COMMAND_LOG}"
  grep -F ' pull ' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E 'systemctl reload caddy| up -d |sentrybox-check=backup' "${ERROR_HUB_COMMAND_LOG}"
  [ ! -e "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -eq 0 ]
  grep -Fx "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_FAKE_HEAD_SHA}" "${state}"
}

@test "a repeated release fails with its checkpoint intact on runtime or routing drift" {
  commit_candidate_and_repeat_request
  running_image="${ERROR_HUB_FAKE_STATE}/running-image"
  approved_image="$(cat "${running_image}")"
  pending="${fixture_root}/var/lib/sentrybox-deploy/deploy-routing.pending"
  for problem in wrong-image unhealthy missing pending-route; do
    printf '%s\n' "${approved_image}" >"${running_image}"
    case "${problem}" in
      wrong-image) printf 'unrelated-image\n' >"${running_image}" ;;
      unhealthy) export ERROR_HUB_FAKE_CONTAINER_STATE='running unhealthy' ;;
      missing) rm "${running_image}" ;;
      pending-route) : >"${pending}" ;;
    esac
    write_valid_request
    run "${repository_root}/deploy/home-dev/deploy.sh"
    [ "${status}" -ne 0 ]
    sha256sum -c "${fixture_root}/before-repeat"
    unset ERROR_HUB_FAKE_CONTAINER_STATE
  done
  [ -f "${pending}" ]
  ! grep -E 'systemctl reload caddy| up -d ' "${ERROR_HUB_COMMAND_LOG}"
}

@test "a repeated release checks registry approval and the committed identity before accepting the runtime" {
  commit_candidate_and_repeat_request
  export ERROR_HUB_FAKE_TAG_DIGEST='sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *'differs from the approved release digest'* ]]
  sha256sum -c "${fixture_root}/before-repeat"
  ! grep -E ' compose | inspect ' "${ERROR_HUB_COMMAND_LOG}"
  write_valid_request
  export ERROR_HUB_FAKE_APPROVED_DIGEST="${ERROR_HUB_FAKE_TAG_DIGEST}"
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *'committed image for this SHA differs'* ]]
  sha256sum -c "${fixture_root}/before-repeat"
  ! grep -E ' compose | inspect ' "${ERROR_HUB_COMMAND_LOG}"
}

@test "mixed runtime reload validates the exact image before forcibly remounting the manifest" {
  write_runtime_state
  touch "${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  chmod 0755 "${fixture_root}/etc"
  mixed="${fixture_root}/etc/sentrybox/mixed-projects.json"
  printf '{"version":3}\n' >"${mixed}"
  chmod 0644 "${mixed}"
  export ERROR_HUB_FAKE_PROFILE_FAIL=1
  run "${repository_root}/deploy/home-dev/runtime.sh" reload-project-config
  [ "${status}" -ne 0 ]
  ! grep -q ' up -d ' "${ERROR_HUB_COMMAND_LOG}"
  export ERROR_HUB_FAKE_PROFILE_FAIL=0
  run "${repository_root}/deploy/home-dev/runtime.sh" reload-project-config
  [ "${status}" -eq 0 ]
  grep -F 'SENTRYBOX_PROJECT_PROFILE=home-dev-mixed' "${ERROR_HUB_COMMAND_LOG}"
  grep -F ' up -d --wait --remove-orphans --force-recreate sentrybox' "${ERROR_HUB_COMMAND_LOG}"
}

@test "bad mixed manifest ownership blocks startup but cannot prevent bounded stop" {
  write_runtime_state
  touch "${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  mixed="${fixture_root}/etc/sentrybox/mixed-projects.json"
  touch "${mixed}"
  chmod 0666 "${mixed}"
  run "${repository_root}/deploy/home-dev/runtime.sh" reload
  [ "${status}" -ne 0 ]
  run "${repository_root}/deploy/home-dev/runtime.sh" stop
  [ "${status}" -eq 0 ]
  grep -F ' stop --timeout 30 sentrybox' "${ERROR_HUB_COMMAND_LOG}"
}

@test "manual mixed rollback refuses an incompatible previous image before any runtime or database change" {
  write_runtime_state
  cp -p "${fixture_root}/var/lib/sentrybox-deploy/current.env" "${fixture_root}/var/lib/sentrybox-deploy/previous.env"
  chmod 0755 "${fixture_root}/etc"
  mixed="${fixture_root}/etc/sentrybox/mixed-projects.json"
  printf '{"version":3}\n' >"${mixed}"
  chmod 0644 "${mixed}"
  export ERROR_HUB_FAKE_PROFILE_FAIL=1
  run "${repository_root}/deploy/home-dev/rollback.sh"
  [ "${status}" -ne 0 ]
  grep -F 'SENTRYBOX_PROJECT_PROFILE=home-dev-mixed' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E 'rollback-integrity|rollback-restore| up -d | stop --timeout' "${ERROR_HUB_COMMAND_LOG}"
}


@test "automatic mixed rollback keeps maintenance and stops candidate without starting incompatible previous image" {
  write_runtime_state
  previous_image="${image}"
  sha_before="$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")"
  printf 'live-database\n' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  chmod 0755 "${fixture_root}/etc"
  mixed="${fixture_root}/etc/sentrybox/mixed-projects.json"
  printf '{"version":3}\n' >"${mixed}"
  chmod 0644 "${mixed}"
  export ERROR_HUB_FAKE_INCOMPATIBLE_IMAGE="${previous_image}"
  export ERROR_HUB_FAKE_READINESS_FAIL=1
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "${status}" -ne 0 ]
  [[ "${output}" == *'Previous image cannot validate the selected project profile'* ]]
  [[ "${output}" == *'the failed candidate was stopped'* ]]
  grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")" = "${sha_before}" ]
  ! grep -E 'rollback-integrity|rollback-restore' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -F "ERROR_HUB_IMAGE=${previous_image} compose" "${ERROR_HUB_COMMAND_LOG}" | grep -q ' up -d '
}

@test "runtime reload refuses concurrent deployment without a Compose operation" {
  write_runtime_state
  lock="${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  touch "${lock}"
  exec 8<"${lock}"
  flock -n 8
  run "${repository_root}/deploy/home-dev/runtime.sh" reload
  [ "${status}" -ne 0 ]
  [[ "${output}" == *'owns the runtime lock'* ]]
  ! grep -E ' compose |validate-project-config' "${ERROR_HUB_COMMAND_LOG}"
}

@test "failed protected mixed remount stops the unhealthy candidate and retains maintenance routing" {
  write_runtime_state
  touch "${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  chmod 0755 "${fixture_root}/etc"
  mixed="${fixture_root}/etc/sentrybox/mixed-projects.json"
  printf '{"version":3}\n' >"${mixed}"
  chmod 0644 "${mixed}"
  sha_before="$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")"
  export ERROR_HUB_FAKE_UP_FAIL=1
  run "${repository_root}/deploy/home-dev/runtime.sh" reload-project-config
  [ "${status}" -ne 0 ]
  grep -F 'up -d --wait --remove-orphans --force-recreate sentrybox' "${ERROR_HUB_COMMAND_LOG}"
  grep -F 'stop --timeout 30 sentrybox' "${ERROR_HUB_COMMAND_LOG}"
  grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")" = "${sha_before}" ]
  export ERROR_HUB_FAKE_UP_FAIL=0
  run "${repository_root}/deploy/home-dev/runtime.sh" reload-project-config
  [ "${status}" -eq 0 ]
  ! grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "$(sha256sum "${fixture_root}/var/lib/sentrybox-deploy/current.env")" = "${sha_before}" ]
}

@test "stored mixed binding drift blocks protected remount before Caddy and Compose mutation" {
  write_runtime_state
  touch "${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  chmod 0755 "${fixture_root}/etc"
  mixed="${fixture_root}/etc/sentrybox/mixed-projects.json"
  printf '{"version":3}\n' >"${mixed}"
  chmod 0644 "${mixed}"
  printf 'fixture' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_STORED_BINDING_FAIL=1
  run "${repository_root}/deploy/home-dev/runtime.sh" reload-project-config
  [ "${status}" -ne 0 ]
  grep -F -- '--runtime-bindings' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E ' up -d |systemctl reload caddy' "${ERROR_HUB_COMMAND_LOG}"
}

@test "ordinary reload refuses legacy runtime if mixed rows outlive the selected manifest" {
  write_runtime_state
  touch "${fixture_root}/var/lib/sentrybox-deploy/deployment.lock"
  printf 'fixture' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  export ERROR_HUB_FAKE_LEGACY_BINDING_FAIL=1
  run "${repository_root}/deploy/home-dev/runtime.sh" reload
  [ "${status}" -ne 0 ]
  grep -F 'sentrybox-check=reload-integrity' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E ' up -d |systemctl reload caddy' "${ERROR_HUB_COMMAND_LOG}"
}

@test "invalid optional provision source does not prevent trusted base runtime startup" {
  write_runtime_state
  printf 'enabled\n' >"${fixture_root}/var/lib/sentrybox-deploy/runtime-project-provision-enabled"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/runtime-project-provision-enabled"
  printf 'reference-and-runtime-events\n' >"${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"

  run "${repository_root}/deploy/home-dev/runtime.sh" start

  [ "${status}" -eq 0 ]
  [[ "${output}" == *'Runtime project creation is disabled; the optional provisioning inputs are unavailable or invalid.'* ]]
  grep -E 'compose .*compose.yaml up -d' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
  grep -Fx 'reference-and-runtime-events' "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
}

@test "compatible base recovery does not report provisioning ready when optional source is missing" {
  setup_fenced_previous
  rm -- "${fixture_root}/var/lib/sentrybox/project-provision"
  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *'Runtime project creation remains paused; optional provisioning was not restored.'* ]]
  grep -E '^paused [0-9a-f]{64} [0-9a-f-]{36}$' "${ERROR_HUB_FAKE_STATE}/provision"
  ! grep -E 'rollback-restore|project-provision-control.mjs reopen' "${ERROR_HUB_COMMAND_LOG}"
  grep -Fx 'live-with-newer-event' "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  run grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "${status}" -ne 0 ]
}

@test "compatible base recovery leaves creation paused if the optional mount is absent despite valid host inputs" {
  setup_fenced_previous
  export ERROR_HUB_FAKE_PROVISION_MOUNT_MISSING=1
  run "${repository_root}/deploy/home-dev/deploy.sh"

  [ "${status}" -ne 0 ]
  [[ "${output}" == *'Runtime project creation remains paused; optional provisioning was not restored.'* ]]
  grep -E '^paused [0-9a-f]{64} [0-9a-f-]{36}$' "${ERROR_HUB_FAKE_STATE}/provision"
  grep -F 'exec -T sentrybox test -r /run/secrets/sentrybox-project-provision' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -E 'rollback-restore|project-provision-control.mjs reopen' "${ERROR_HUB_COMMAND_LOG}"
  grep -Fx 'live-with-newer-event' "${fixture_root}/var/lib/sentrybox/data/error-hub.sqlite"
  run grep -F 'respond "temporarily unavailable" 503' "${fixture_root}/etc/caddy/Caddyfile.d/sentrybox.caddy"
  [ "${status}" -ne 0 ]
}

write_v9_rollout_pin() {
  printf 'v1 %s %s %s\n' "$1" "$2" '66666666-6666-4666-8666-666666666666' >"${fixture_root}/var/lib/sentrybox-deploy/provision-v9-rollout.pin"
  chmod 0600 "${fixture_root}/var/lib/sentrybox-deploy/provision-v9-rollout.pin"
}

set_v9_held_fixture() {
  previous_sha="${ERROR_HUB_FAKE_HEAD_SHA}"
  target_sha="${ERROR_HUB_EXPECTED_SHA}"
  target_digest='sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  hold_nonce='66666666-6666-4666-8666-666666666666'
  state_path="${fixture_root}/var/lib/sentrybox-deploy"
  control_path="${fixture_root}/opt/sentrybox-control"
  target_install="${control_path}/releases/${target_sha}/deploy/home-dev/install.sh"
  rm "${state_path}/deploy-request.json"
  write_runtime_state
  mkdir -p "${control_path}/releases/${previous_sha}/deploy" "${control_path}/releases/${target_sha}/deploy"
  cp -R "${repository_root}/deploy/home-dev" "${control_path}/releases/${previous_sha}/deploy/"
  cp -R "${repository_root}/deploy/home-dev" "${control_path}/releases/${target_sha}/deploy/"
  rm -r "${control_path}/current"
  ln -s "releases/${previous_sha}" "${control_path}/current"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox.service"
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.socket"
  export ERROR_HUB_CONTROL_ONLY_FIXTURE=1
  cat >"${fixture_root}/fake-bin/busctl" <<'STUB'
#!/bin/sh
[ "$1 $2 $3 $4 $6 $7" = '--system --json=short get-property org.freedesktop.systemd1 org.freedesktop.systemd1.Unit Conditions' ] || exit 1
case "$5" in
  /org/freedesktop/systemd1/unit/sentrybox_2ddeploy_2dwebhook_2eservice|/org/freedesktop/systemd1/unit/sentrybox_2ddeploy_2drequest_2esocket) ;;
  *) exit 1 ;;
esac
if [ -f "${ERROR_HUB_FAKE_STATE}/stale-v9-condition" ]; then
  printf '%s\n' '{"type":"a(sbbsi)","data":[]}'
else
  printf '%s\n' '{"type":"a(sbbsi)","data":[["ConditionPathExists",false,true,"/var/lib/sentrybox-deploy/provision-v9-rollout.hold",0]]}'
fi
STUB
  chmod +x "${fixture_root}/fake-bin/busctl"
  printf '%s' 'ghcr.io/pbuchman/sentrybox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' >"${ERROR_HUB_FAKE_STATE}/running-image"
  for installed in sentrybox.service sentrybox-deploy.service sentrybox-deploy-webhook.service \
    sentrybox-deploy-request@.service sentrybox-deploy-bootstrap.service sentrybox-deploy-request.socket; do
    install -m0644 "${repository_root}/deploy/home-dev/${installed}" "${fixture_root}/etc/systemd/system/${installed}"
  done
  for installed in sentrybox.caddy sentrybox-deploy.caddy; do
    install -m0644 "${repository_root}/deploy/home-dev/caddy-${installed}" "${fixture_root}/etc/caddy/Caddyfile.d/${installed}"
  done
  printf '%s\n' "${hold_nonce}" >"${state_path}/provision-v9-rollout.hold"
  for unit in sentrybox-deploy-webhook.service sentrybox-deploy-request.socket; do
    dropin="${fixture_root}/etc/systemd/system/${unit}.d"
    mkdir -m0755 "$dropin"
    printf '[Unit]\nConditionPathExists=!/var/lib/sentrybox-deploy/provision-v9-rollout.hold\n' >"${dropin}/90-provision-v9-rollout-hold.conf"
    chmod 0644 "${dropin}/90-provision-v9-rollout-hold.conf"
  done
}

@test "rollout pin rejects wrong request SHA or wrong approved index before any containers or routing" {
  write_v9_rollout_pin "${ERROR_HUB_FAKE_HEAD_SHA}" "sha256:$(printf 'b%.0s' {1..64})"
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"not the pinned canonical rollout"* ]]
  ! grep -Eq '^docker |^caddy |^systemctl .* (start|stop|reload)' "${ERROR_HUB_COMMAND_LOG}"

  write_valid_request
  write_v9_rollout_pin "${ERROR_HUB_EXPECTED_SHA}" "sha256:$(printf 'a%.0s' {1..64})"
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"not the pinned canonical rollout"* ]]
  ! grep -Eq '^docker |^caddy |^systemctl .* (start|stop|reload)' "${ERROR_HUB_COMMAND_LOG}"
}

@test "control-only install holds pin through selector interruption and resumes only the exact target without service writes" {
  set_v9_held_fixture
  cat >"${fixture_root}/fake-bin/mv" <<'STUB'
#!/bin/sh
for last; do :; done
if [ "$last" = "${ERROR_HUB_TEST_ROOT}/opt/sentrybox-control/current" ] && [ "${ERROR_HUB_FIXTURE_FAIL_SELECTOR:-0}" = 1 ]; then
  [ -f "${ERROR_HUB_TEST_ROOT}/var/lib/sentrybox-deploy/provision-v9-rollout.pin" ] || exit 98
  exit 73
fi
exec /bin/mv "$@"
STUB
  chmod +x "${fixture_root}/fake-bin/mv"
  export ERROR_HUB_FIXTURE_FAIL_SELECTOR=1
  run "$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce"
  [ "$status" -ne 0 ]
  [ "$(readlink "${control_path}/current")" = "releases/${previous_sha}" ]
  grep -Fxq "v1 ${target_sha} ${target_digest} ${hold_nonce}" "${state_path}/provision-v9-rollout.pin"
  unset ERROR_HUB_FIXTURE_FAIL_SELECTOR
  run "$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce"
  [ "$status" -eq 0 ]
  [ "$(readlink "${control_path}/current")" = "releases/${target_sha}" ]
  ! grep -Eq '^docker .* (pull|run|stop|start|compose|rm) |^caddy |^tailscale |^systemctl (start|stop|reload|restart|enable|daemon-reload)' "${ERROR_HUB_COMMAND_LOG}"
  grep -q '^docker .* inspect --type container ' "${ERROR_HUB_COMMAND_LOG}"
  grep -q '^curl .*127.0.0.1:8141/health/ready' "${ERROR_HUB_COMMAND_LOG}"
  [ -f "${ERROR_HUB_FAKE_STATE}/active-sentrybox-worker-relay.socket" ]
}

@test "control-only install rejects a missing hold, changed unit and existing in-flight deployment" {
  set_v9_held_fixture
  test_cmd=("$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce")
  : >"${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy.service"
  run "${test_cmd[@]}"
  [ "$status" -ne 0 ]
  rm "${ERROR_HUB_FAKE_STATE}/active-sentrybox-deploy.service"
  target_unit="${target_install%/*}/sentrybox.service"
  printf '# wrong change\n' >>"$target_unit"
  run "${test_cmd[@]}"
  [ "$status" -ne 0 ]
  cp "${repository_root}/deploy/home-dev/sentrybox.service" "$target_unit"
  rm "${state_path}/provision-v9-rollout.hold"
  run "${test_cmd[@]}"
  [ "$status" -ne 0 ]
  [ ! -e "${state_path}/provision-v9-rollout.pin" ]
  [ "$(readlink "${control_path}/current")" = "releases/${previous_sha}" ]
}

@test "rollout pin preserves the hold and normal exact release lifecycle without accepting a successor" {
  digest="sha256:$(printf 'b%.0s' {1..64})"
  write_v9_rollout_pin "${ERROR_HUB_EXPECTED_SHA}" "$digest"
  hold="${fixture_root}/var/lib/sentrybox-deploy/provision-v9-rollout.hold"
  printf '%s\n' '66666666-6666-4666-8666-666666666666' >"$hold"
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"intake is held"* ]]
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/deploy-request.json" ]
  ! grep -Eq '^docker |^caddy ' "${ERROR_HUB_COMMAND_LOG}"

  rm "$hold"
  run "${repository_root}/deploy/home-dev/deploy.sh"
  [ "$status" -eq 0 ]
  grep -Fq "ERROR_HUB_DEPLOYED_SHA=${ERROR_HUB_EXPECTED_SHA}" "${fixture_root}/var/lib/sentrybox-deploy/current.env"
  [ -f "${fixture_root}/var/lib/sentrybox-deploy/provision-v9-rollout.pin" ]
}

@test "control-only install refuses an effective frozen v8 reconcile path and never publishes a pin" {
  set_v9_held_fixture
  : >"${ERROR_HUB_FAKE_STATE}/stale-effective-deploy-reconcile"
  run "$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce"
  [ "$status" -ne 0 ]
  [ ! -e "${state_path}/provision-v9-rollout.pin" ]
  [ "$(readlink "${control_path}/current")" = "releases/${previous_sha}" ]
  ! grep -Eq '^caddy |^tailscale |^systemctl (start|stop|reload|restart|enable|daemon-reload)' "${ERROR_HUB_COMMAND_LOG}"
}

@test "control-only requires the expected healthy old container, not just an active exited unit" {
  set_v9_held_fixture
  export ERROR_HUB_FAKE_CONTAINER_STATE="running unhealthy"
  run "$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce"
  [ "$status" -ne 0 ]
  [ ! -e "${state_path}/provision-v9-rollout.pin" ]
  [ "$(readlink "${control_path}/current")" = "releases/${previous_sha}" ]
}

@test "control-only rejects an instance-specific request override beyond the representative probe" {
  set_v9_held_fixture
  instance_override="${fixture_root}/run/systemd/system/sentrybox-deploy-request@9-peer.service.d"
  mkdir -p "${instance_override}"
  printf '[Service]\nExecStart=\n' >"${instance_override}/override.conf"
  run "$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce"
  [ "$status" -ne 0 ]
  [ ! -e "${state_path}/provision-v9-rollout.pin" ]
  [ "$(readlink "${control_path}/current")" = "releases/${previous_sha}" ]
}

@test "control-only rejects a stale manager condition even when the expected drop-in bytes are present" {
  set_v9_held_fixture
  : >"${ERROR_HUB_FAKE_STATE}/stale-v9-condition"
  run "$target_install" --control-only-v9 "$previous_sha" "$target_sha" "$target_digest" "$hold_nonce"
  [ "$status" -ne 0 ]
  [ ! -e "${state_path}/provision-v9-rollout.pin" ]
}

select_bootstrap_image_gate_fixture() {
  set_v9_held_fixture
  : >"${ERROR_HUB_COMMAND_LOG}"
  ln -sfn "releases/${target_sha}" "${control_path}/current"
  rm "${state_path}/provision-v9-rollout.hold"
  write_optional_provision_fixture_files
  printf 'enabled\n' >"${state_path}/runtime-project-provision-enabled"
  chmod 0600 "${state_path}/runtime-project-provision-enabled"
  write_v9_rollout_pin "${target_sha}" "${target_digest}"
}

try_bootstrap_compose_up() {
  run env ERROR_HUB_IMAGE="$1" bash -c '
    set -euo pipefail
    source "$1"
    ERROR_HUB_RUNTIME_ENV_FILE="${error_hub_runtime_environment_file}" error_hub_docker_compose up -d sentrybox
  ' _ "${repository_root}/deploy/home-dev/common.sh"
  [ "$status" -eq 0 ]
}

@test "ordinary reboot of the old committed image cannot inherit the optional mount via a generic enabled marker" {
  select_bootstrap_image_gate_fixture
  run "${repository_root}/deploy/home-dev/runtime.sh" start
  [ "$status" -eq 0 ]
  grep -F ' up -d' "${ERROR_HUB_COMMAND_LOG}"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
}

@test "only the exact approved first image and selected guarded controller get the bootstrap mount" {
  select_bootstrap_image_gate_fixture
  flag="${state_path}/runtime-project-provision-enabled"
  printf 'enabled-v9 %s %s\n' "${target_sha}" "${target_digest}" >"$flag"
  candidate="ghcr.io/pbuchman/sentrybox@${target_digest}"
  old="ghcr.io/pbuchman/sentrybox@sha256:$(printf 'a%.0s' {1..64})"

  run "${repository_root}/deploy/home-dev/runtime.sh" start
  [ "$status" -eq 0 ]
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"

  : >"${ERROR_HUB_COMMAND_LOG}"
  try_bootstrap_compose_up "$candidate"
  grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"

  : >"${ERROR_HUB_COMMAND_LOG}"
  printf '%s\n' "${hold_nonce}" >"${state_path}/provision-v9-rollout.hold"
  try_bootstrap_compose_up "$candidate"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
  rm "${state_path}/provision-v9-rollout.hold"

  : >"${ERROR_HUB_COMMAND_LOG}"
  ln -sfn "releases/${previous_sha}" "${control_path}/current"
  try_bootstrap_compose_up "$candidate"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"

  ln -sfn "releases/${target_sha}" "${control_path}/current"
  chmod 0644 "$flag"
  : >"${ERROR_HUB_COMMAND_LOG}"
  try_bootstrap_compose_up "$candidate"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
  chmod 0600 "$flag"

  : >"${ERROR_HUB_COMMAND_LOG}"
  rm "${state_path}/provision-v9-rollout.pin"
  try_bootstrap_compose_up "$candidate"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"

  : >"${ERROR_HUB_COMMAND_LOG}"
  write_runtime_state "$candidate" "${target_sha}"
  try_bootstrap_compose_up "$candidate"
  grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
  : >"${ERROR_HUB_COMMAND_LOG}"
  write_v9_rollout_pin "${target_sha}" "sha256:$(printf 'a%.0s' {1..64})"
  try_bootstrap_compose_up "$candidate"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
  rm "${state_path}/provision-v9-rollout.pin"
  : >"${ERROR_HUB_COMMAND_LOG}"
  try_bootstrap_compose_up "$old"
  ! grep -F 'compose.provision.yaml' "${ERROR_HUB_COMMAND_LOG}"
}
