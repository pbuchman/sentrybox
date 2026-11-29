#!/usr/bin/env bash
set -euo pipefail

# Query fixed canonical endpoints over TLS. This is deliberately independent
# of the webhook request and of the registry that supplies the commit tag.
sha="${1:?Expected a commit SHA}"
[[ "${sha}" =~ ^[0-9a-f]{40}$ ]]
api=https://api.github.com/repos/pbuchman/sentrybox/actions
github_json() {
  curl --fail --silent --show-error --proto '=https' --connect-timeout 5 \
    --max-time 20 --retry 2 --header 'Accept: application/vnd.github+json' "$1"
}

run_identity="$(github_json "${api}/workflows/release-image.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=2" \
  | jq --exit-status --raw-output --arg sha "${sha}" '
      select(.total_count == 1 and (.workflow_runs | length) == 1)
      | .workflow_runs[0]
      | select(.repository.full_name == "pbuchman/sentrybox"
          and .head_repository.full_name == "pbuchman/sentrybox"
          and .head_sha == $sha and .head_branch == "main" and .event == "push"
          and .path == ".github/workflows/release-image.yml"
          and .conclusion == "success" and .status == "completed")
      | [.id,.run_attempt] | @tsv')" || {
  echo 'No unique successful canonical release workflow for this commit.' >&2
  exit 1
}
IFS=$'\t' read -r run_id attempt <<< "${run_identity}"
[[ "${run_id}" =~ ^[1-9][0-9]*$ && "${attempt}" =~ ^[1-9][0-9]*$ ]]

# Query the specific attempt. Reject partial/ambiguous results if a future
# workflow grows beyond this page; never silently select a different job.
digest="$(github_json "${api}/runs/${run_id}/attempts/${attempt}/jobs?per_page=100" \
  | jq --exit-status --raw-output --arg sha "${sha}" --argjson run "${run_id}" --argjson attempt "${attempt}" '
      select(.total_count == (.jobs | length))
      | [.jobs[] | select(.run_id == $run and .run_attempt == $attempt and
            .head_sha == $sha and .status == "completed" and .conclusion == "success")
          | .name | capture("^Approved release (?<digest>sha256:[a-f0-9]{64})$").digest]
      | select(length == 1) | .[0]')" || {
  echo 'The canonical release attempt has no unique approved index.' >&2
  exit 1
}
printf 'Release approval: https://github.com/pbuchman/sentrybox/actions/runs/%s/attempts/%s (%s)\n' \
  "${run_id}" "${attempt}" "${digest}" >&2
printf '%s\n' "${digest}"
