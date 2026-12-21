#!/usr/bin/env bats

setup() {
  repository_root="$(cd "${BATS_TEST_DIRNAME}/../../.." && pwd)"
  fixture_directory="$(mktemp -d "${BATS_TEST_TMPDIR}/network-contract.XXXXXX")"
  fake_bin="${fixture_directory}/bin"
  mkdir -p "${fake_bin}"

  export FAKE_TAILSCALE_STATUS_JSON="${fixture_directory}/tailscale-status.json"
  export FAKE_SERVE_BEFORE_JSON="${fixture_directory}/serve-before.json"
  export FAKE_SERVE_AFTER_JSON="${fixture_directory}/serve-after.json"
  export FAKE_SERVE_STATE="${fixture_directory}/serve-applied"
  export FAKE_CALL_LOG="${fixture_directory}/calls.log"
  export FAKE_CURL_EXIT_STATUS=0
  export ERROR_HUB_TEST_MODE=1
  ERROR_HUB_TEST_ROOT="$(mktemp -d /tmp/sentrybox-network.XXXXXX)"
  export ERROR_HUB_TEST_ROOT
  mkdir -p "${ERROR_HUB_TEST_ROOT}/etc/sentrybox/probes"
  printf 'Authorization: Bearer %043d\n' 0 >"${ERROR_HUB_TEST_ROOT}/etc/sentrybox/probes/probe-operator.header"
  # This suite also runs as a non-root user on macOS. Linux Bats exercises
  # the real root ownership and mode checks in the deploy suite.
  cat >"${fake_bin}/stat" <<'SCRIPT'
#!/usr/bin/env bash
case "$2" in
  '%a:%u:%g') echo 700:0:0 ;;
  '%a:%u:%g:%h') echo 600:0:0:1 ;;
  '%s') echo 66 ;;
  *) exec /usr/bin/stat "$@" ;;
esac
SCRIPT
  chmod +x "${fake_bin}/stat"
  export ERROR_HUB_TAILSCALE_BIN="${fake_bin}/tailscale"
  export ERROR_HUB_SUDO_BIN="${fake_bin}/sudo"
  export ERROR_HUB_CURL_BIN="${fake_bin}/curl"
  export ERROR_HUB_NODE_BIN="$(command -v node)"
  maintenance_container_name="sentrybox-maintenance-contract-$$-${RANDOM}"
  maintenance_headers="${fixture_directory}/maintenance-headers"
  unset ERROR_HUB_PRIVATE_ORIGIN

  printf '%s\n' '{"BackendState":"Running","Self":{"Online":true,"DNSName":"unit-test-node.example.ts.net."}}' >"${FAKE_TAILSCALE_STATUS_JSON}"
  printf '%s\n' '{}' >"${FAKE_SERVE_BEFORE_JSON}"
  write_exact_serve_mapping "${FAKE_SERVE_AFTER_JSON}"
  : >"${FAKE_CALL_LOG}"

  cat >"${ERROR_HUB_SUDO_BIN}" <<'SCRIPT'
#!/usr/bin/env bash
set -euo pipefail
exec "$@"
SCRIPT

  cat >"${ERROR_HUB_TAILSCALE_BIN}" <<'SCRIPT'
#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" -eq 2 && "$1" == "status" && "$2" == "--json" ]]; then
  cat "${FAKE_TAILSCALE_STATUS_JSON}"
  exit 0
fi

if [[ "$#" -eq 3 && "$1" == "serve" && "$2" == "status" && "$3" == "--json" ]]; then
  if [[ -f "${FAKE_SERVE_STATE}" ]]; then
    cat "${FAKE_SERVE_AFTER_JSON}"
  else
    cat "${FAKE_SERVE_BEFORE_JSON}"
  fi
  exit 0
fi

if [[ "$#" -eq 5 && "$1" == "serve" && "$2" == "--yes" && "$3" == "--bg" && "$4" == "--https=8443" && "$5" == "http://127.0.0.1:8141" ]]; then
  printf '%s\n' "serve apply" >>"${FAKE_CALL_LOG}"
  : >"${FAKE_SERVE_STATE}"
  exit 0
fi

if [[ "$#" -eq 4 && "$1" == "serve" && "$2" == "--yes" && "$3" == "--https=8443" && "$4" == "off" ]]; then
  printf '%s\n' "serve rollback" >>"${FAKE_CALL_LOG}"
  rm -f "${FAKE_SERVE_STATE}"
  exit 0
fi

printf 'Unexpected tailscale invocation: %s\n' "$*" >&2
exit 64
SCRIPT

  cat >"${ERROR_HUB_CURL_BIN}" <<'SCRIPT'
#!/usr/bin/env bash
set -euo pipefail
printf 'curl %s\n' "$*" >>"${FAKE_CALL_LOG}"
if [[ "${*: -1}" == https://* && "${FAKE_CURL_EXIT_STATUS}" != 0 ]]; then exit "${FAKE_CURL_EXIT_STATUS}"; fi
if [[ "$*" == *"--header @${ERROR_HUB_TEST_ROOT}/etc/sentrybox/probes/probe-operator.header "* ]]; then
  printf 200
else
  printf '%s' "${FAKE_ANONYMOUS_STATUS:-401}"
fi
SCRIPT

  chmod +x "${ERROR_HUB_SUDO_BIN}" "${ERROR_HUB_TAILSCALE_BIN}" "${ERROR_HUB_CURL_BIN}"
}

teardown() {
  docker rm --force "${maintenance_container_name}" >/dev/null 2>&1 || true
  rm -rf "${fixture_directory}" "${ERROR_HUB_TEST_ROOT}"
}

write_exact_serve_mapping() {
  local destination="$1"
  printf '%s\n' '{"TCP":{"8443":{"HTTPS":true}},"Web":{"unit-test-node.example.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8141"}}}}}' >"${destination}"
}

run_tailscale_setup() {
  PATH="${fake_bin}:${PATH}" run "${repository_root}/deploy/home-dev/configure-tailscale.sh"
}

@test "Tailscale Serve derives the private origin from Self.DNSName" {
  run_tailscale_setup

  [ "${status}" -eq 0 ]
  [[ "${output}" == *"https://unit-test-node.example.ts.net:8443"* ]]
  grep -Fx "serve apply" "${FAKE_CALL_LOG}"
  grep -F "https://unit-test-node.example.ts.net:8443/health/ready" "${FAKE_CALL_LOG}"
}

@test "configured private origin must match the current Tailscale peer" {
  export ERROR_HUB_PRIVATE_ORIGIN="https://different-node.example.ts.net:8443"

  run_tailscale_setup

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"does not match"* ]]
  ! grep -Fq "serve apply" "${FAKE_CALL_LOG}"
}

@test "structurally invalid Serve JSON is rejected and the new mapping is rolled back" {
  printf '%s\n' '{"TCP":{"8443":{"HTTPS":true}},"Web":{"different-node.example.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8141"}}}}}' >"${FAKE_SERVE_AFTER_JSON}"

  run_tailscale_setup

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"required private proxy"* ]]
  grep -Fx "serve apply" "${FAKE_CALL_LOG}"
  grep -Fx "serve rollback" "${FAKE_CALL_LOG}"
}

@test "an anonymous runtime cannot acquire a new Serve mapping" {
  export FAKE_ANONYMOUS_STATUS=200
  run_tailscale_setup
  [ "${status}" -ne 0 ]
  ! grep -Fq "serve apply" "${FAKE_CALL_LOG}"
  ! grep -Fq ".header" "${FAKE_CALL_LOG}"
}

@test "a failed readiness probe rolls back a newly created Serve mapping" {
  export FAKE_CURL_EXIT_STATUS=22

  run_tailscale_setup

  [ "${status}" -ne 0 ]
  grep -Fx "serve apply" "${FAKE_CALL_LOG}"
  grep -Fx "serve rollback" "${FAKE_CALL_LOG}"
}

@test "an existing conflicting port 8443 mapping is never overwritten" {
  printf '%s\n' '{"TCP":{"8443":{"HTTPS":true}},"Web":{"unit-test-node.example.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:9999"}}}}}' >"${FAKE_SERVE_BEFORE_JSON}"

  run_tailscale_setup

  [ "${status}" -ne 0 ]
  [[ "${output}" == *"already has a conflicting mapping"* ]]
  ! grep -Fq "serve apply" "${FAKE_CALL_LOG}"
  ! grep -Fq "serve rollback" "${FAKE_CALL_LOG}"
}

@test "an existing exact mapping is verified without being recreated" {
  write_exact_serve_mapping "${FAKE_SERVE_BEFORE_JSON}"

  run_tailscale_setup

  [ "${status}" -eq 0 ]
  ! grep -Fq "serve apply" "${FAKE_CALL_LOG}"
  ! grep -Fq "serve rollback" "${FAKE_CALL_LOG}"
  grep -F "https://unit-test-node.example.ts.net:8443/health/ready" "${FAKE_CALL_LOG}"
}

@test "Caddy validates and enforces the complete public route matrix" {
  run "${repository_root}/deploy/home-dev/test/verify-caddy-routes.sh"

  [ "${status}" -eq 0 ]
}

@test "checked-in maintenance route returns bounded 503 responses with Retry-After" {
  caddy_image="caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d"
  maintenance_fragment="${repository_root}/deploy/home-dev/caddy-sentrybox-maintenance.caddy"

  run docker run --rm \
    --volume "${maintenance_fragment}:/etc/caddy/Caddyfile:ro" \
    "${caddy_image}" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  [ "${status}" -eq 0 ]

  docker run --detach \
    --name "${maintenance_container_name}" \
    --publish 127.0.0.1::80 \
    --volume "${maintenance_fragment}:/etc/caddy/Caddyfile:ro" \
    "${caddy_image}" \
    caddy run --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  port_mapping="$(docker port "${maintenance_container_name}" 80/tcp)"
  host_port="${port_mapping##*:}"
  [[ "${host_port}" =~ ^[0-9]+$ ]]

  maintenance_ready=false
  for _attempt in {1..40}; do
    status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
      --max-time 5 --header 'Host: errors.intexuraos.cloud' \
      "http://127.0.0.1:${host_port}/not-exposed" || true)"
    if [[ "${status}" == "404" ]]; then
      maintenance_ready=true
      break
    fi
    sleep 0.25
  done
  [ "${maintenance_ready}" = true ]

  for method in POST OPTIONS; do
    status="$(curl --silent --output /dev/null --dump-header "${maintenance_headers}" \
      --write-out '%{http_code}' --max-time 5 --request "${method}" \
      --header 'Host: errors.intexuraos.cloud' \
      "http://127.0.0.1:${host_port}/api/1/envelope/")"
    [ "${status}" = 503 ]
    tr -d '\r' <"${maintenance_headers}" | grep -Eiq '^Retry-After: 120$'
  done

  status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
    --max-time 5 --request GET --header 'Host: errors.intexuraos.cloud' \
    "http://127.0.0.1:${host_port}/api/1/envelope/")"
  [ "${status}" = 404 ]
}
