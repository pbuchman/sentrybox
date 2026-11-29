#!/usr/bin/env bash
# Rehearse an adjacent schema upgrade on disposable data with two runtime images.
set -euo pipefail
previous="${1:?previous runtime image required}"
candidate="${2:?candidate runtime image required}"
test_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf -- "${fixture}"' EXIT
mkdir "${fixture}"/{live,probe,checkpoint,retained}
run_node() {
  docker run --rm -i --network none --read-only --cap-drop ALL \
    --user "$(id -u):$(id -g)" --security-opt no-new-privileges \
    "${@:3}" --entrypoint node "$1" --input-type=module - "$2"
}
operation() { run_node "$@" <"${test_dir}/../database-operations.mjs"; }
inspect_rows() { run_node "$@" <"${test_dir}/schema-transition-fixture.mjs"; }

live=(--mount "type=bind,src=${fixture}/live,dst=/data")
checkpoint=(--mount "type=bind,src=${fixture}/checkpoint,dst=/snapshot")
probe=(--mount "type=bind,src=${fixture}/probe,dst=/probe")
inspect_rows "${previous}" seed "${live[@]}"
previous_version="$(inspect_rows "${previous}" inspect "${live[@]}")"
operation "${previous}" online-backup "${live[@]}" \
  --mount "type=bind,src=${fixture}/checkpoint,dst=/backup"
mv "${fixture}/checkpoint/.predeploy.sqlite.tmp" "${fixture}/checkpoint/snapshot.sqlite"
cp "${fixture}/checkpoint/snapshot.sqlite" "${fixture}/probe/migration-probe.sqlite"
operation "${candidate}" migrate-probe "${probe[@]}"
# Exercise the candidate's actual migrated copy as its live database.
mv "${fixture}/probe/migration-probe.sqlite" "${fixture}/live/error-hub.sqlite"
candidate_version="$(inspect_rows "${candidate}" inspect "${live[@]}")"
(( candidate_version == previous_version + 1 ))
inspect_rows "${candidate}" post-upgrade "${live[@]}"

# Run the production finalization with the image that owns the checkpoint.
cp "${fixture}/checkpoint/snapshot.sqlite" "${fixture}/retained/.retained.sqlite.COPY000"
docker run --rm -i --network none --read-only --cap-drop ALL \
  --user "$(id -u):$(id -g)" --security-opt no-new-privileges \
  --mount "type=bind,src=${fixture}/retained,dst=/retained" \
  --entrypoint node "${previous}" --input-type=module - retained-finalize \
  /retained/.retained.sqlite.COPY000 <"${test_dir}/../database-operations.mjs"
mv "${fixture}/retained/.retained.sqlite.COPY000" "${fixture}/checkpoint/snapshot.sqlite"
[[ "$(operation "${previous}" rollback-integrity "${live[@]}")" == recovery-required ]]
operation "${previous}" validate-checkpoint "${checkpoint[@]}"
operation "${previous}" rollback-restore "${checkpoint[@]}" "${live[@]}"
[[ "$(operation "${previous}" rollback-integrity "${live[@]}")" == valid ]]
[[ "$(inspect_rows "${previous}" inspect "${live[@]}")" == "${previous_version}" ]]
printf 'Schema %s -> %s -> %s verified with original issue, event and key configuration.\n' \
  "${previous_version}" "${candidate_version}" "${previous_version}"
