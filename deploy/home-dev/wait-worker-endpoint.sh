#!/usr/bin/env bash
set -euo pipefail

readonly target="${1:?worker TLS target required}"
[[ "${target}" =~ ^[a-z0-9.-]+\.ts\.net:18442$ ]] || { echo "Worker relay target invalid." >&2; exit 1; }
readonly peer="${target%:18442}"
readonly header="${CREDENTIALS_DIRECTORY:?systemd credential directory required}/probe-worker.header"
if [[ ! -f "${header}" || -L "${header}" || ! -r "${header}" ]]; then
  printf 'Worker probe credential unavailable.\n' >&2
  exit 1
fi
if [[ "$(wc -c <"${header}")" -ne 66 ]] ||
  ! LC_ALL=C grep -Exq 'Authorization: Bearer [A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]' "${header}"; then
  printf 'Worker probe credential invalid.\n' >&2
  exit 1
fi

# Check the actual TLS SNI and socket. A pre-auth worker returning 200 to
# anonymous callers must never arm the relay or receive a service credential.
readonly url="https://${peer}:8443/health/ready"
options=(--disable --noproxy '*' --silent --connect-timeout 2 --max-time 5
  --connect-to "${peer}:8443:${target}")
worker_ready() {
  local status
  status="$(curl "${options[@]}" --output /dev/null --write-out '%{http_code}' "${url}")" || return 1
  [[ "${status}" == 401 ]] || return 1
  curl "${options[@]}" --fail --header "@${header}" --write-out '\n%{http_code}' "${url}" \
    | jq -es 'length == 2 and .[1] == 200 and .[0] == {"role":"worker","status":"ready"}' >/dev/null
}
until worker_ready; do sleep 2; done
