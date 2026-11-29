#!/usr/bin/env bash
set -euo pipefail

# install.sh supplies the canonical online peer after validating the operator origin.
readonly target="${1:?worker TLS target required}"
readonly proxy=http://127.0.0.1:8142
[[ "${target}" =~ ^[a-z0-9.-]+\.ts\.net:8444$ ]]

mapping_state() {
  tailscale serve status --json | jq -ers --arg target "${target}" --arg proxy "${proxy}" '
    select(length == 1) | .[0] | select(type == "object")
    | (.Web // {} | with_entries(select(.key | endswith(":8444")))) as $web
    | if any((.AllowFunnel // {}) | to_entries[]; (.key | endswith(":8444")) and .value == true) then "conflict"
      elif .TCP["8444"] == {"HTTPS": true} and $web == {($target): {"Handlers": {"/": {"Proxy": $proxy}}}} then "exact"
      elif ((.TCP // {}) | has("8444")) or ($web | length) != 0 then "conflict"
      else "absent" end'
}

state="$(mapping_state)"
case "${state}" in
  exact) exit 0 ;;
  absent) ;;
  *) printf 'Worker Serve port 8444 has a conflicting or public mapping.\n' >&2; exit 1 ;;
esac

tailscale serve --yes --bg --https=8444 "${proxy}" >/dev/null
if [[ "$(mapping_state)" != exact ]]; then
  tailscale serve --yes --https=8444 off >/dev/null
  printf 'Worker Serve did not retain its private read-only mapping.\n' >&2
  exit 1
fi
