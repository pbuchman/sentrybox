#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=deploy/home-dev/common.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/common.sh"

# install.sh supplies the canonical online peer after validating the operator origin.
action=activate
if [[ "${1:-}" == --check || "${1:-}" == --suspend ]]; then
  action="$1"
  shift
fi
if (( $# != 1 )); then
  printf 'Usage: %s [--check|--suspend] peer.ts.net:18442\n' "${0##*/}" >&2
  exit 2
fi
readonly target="$1"
readonly proxy=http://127.0.0.1:8142
[[ "${target}" =~ ^[a-z0-9.-]+\.ts\.net:18442$ ]]

mapping_state() {
  tailscale serve status --json | jq -ers --arg target "${target}" --arg proxy "${proxy}" '
    select(length == 1) | .[0] | select(type == "object")
    | (.Web // {} | with_entries(select(.key | endswith(":18442")))) as $web
    | if any((.AllowFunnel // {}) | to_entries[]; (.key | endswith(":18442")) and .value == true) then "conflict"
      elif .TCP["18442"] == {"HTTPS": true} and $web == {($target): {"Handlers": {"/": {"Proxy": $proxy}}}} then "exact"
      elif ((.TCP // {}) | has("18442")) or ($web | length) != 0 then "conflict"
      else "absent" end'
}

suspend_mapping() {
  if [[ "${state}" == exact ]]; then
    tailscale serve --yes --https=18442 off >/dev/null
    [[ "$(mapping_state)" == absent ]] || { printf 'Worker Serve is still active.\n' >&2; exit 1; }
  fi
}

# The relay-side TLS check runs only after Serve is reachable. Gate the
# mapping itself on the local worker, then check its ownership before writing.
if [[ "${action}" == activate ]] && ! error_hub_probe_ready "https://${target%:18442}:8443" worker; then
  action=defer
fi
state="$(mapping_state)"
case "${state}" in
  exact|absent) ;;
  *) printf 'Worker Serve port 18442 has a conflicting or public mapping.\n' >&2; exit 1 ;;
esac
case "${action}" in
  --check) exit 0 ;;
  --suspend) suspend_mapping; exit 0 ;;
  defer)
    suspend_mapping
    printf 'Authenticated worker readiness unavailable. Worker Serve remains off.\n' >&2
    exit 75 ;;
esac
if [[ "${state}" == exact ]]; then exit 0; fi

tailscale serve --yes --bg --https=18442 "${proxy}" >/dev/null
if [[ "$(mapping_state)" != exact ]]; then
  tailscale serve --yes --https=18442 off >/dev/null
  printf 'Worker Serve did not retain its private read-only mapping.\n' >&2
  exit 1
fi
