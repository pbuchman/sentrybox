#!/usr/bin/env bash
set -euo pipefail

readonly target="${1:?worker TLS target required}"
[[ "${target}" =~ ^[a-z0-9.-]+\.ts\.net:18442$ ]]
readonly peer="${target%:18442}"
# Probe the same TLS SNI, HTTP Host and upstream socket that workers will use.
until curl --noproxy '*' --fail --silent --connect-timeout 2 --max-time 5 \
  --connect-to "${peer}:8443:${target}" "https://${peer}:8443/health/ready" \
  | jq -es 'length == 1 and .[0] == {"role":"worker","status":"ready"}' >/dev/null; do
  sleep 2
done
