CREATE TABLE runtime_project_provisions (
  operation_id TEXT PRIMARY KEY CHECK (length(operation_id) = 36),
  project_id INTEGER NOT NULL UNIQUE REFERENCES projects(id) ON DELETE RESTRICT,
  key_id INTEGER NOT NULL UNIQUE REFERENCES project_ingest_keys(id) ON DELETE RESTRICT,
  request_fingerprint TEXT NOT NULL CHECK (
    length(request_fingerprint) = 64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*'
  ),
  derivation_version INTEGER NOT NULL CHECK (derivation_version = 1),
  issued_key_hash BLOB NOT NULL CHECK (length(issued_key_hash) = 32),
  receiver_origin_hash TEXT NOT NULL CHECK (
    length(receiver_origin_hash) = 64 AND receiver_origin_hash NOT GLOB '*[^0-9a-f]*'
  ),
  created_at TEXT NOT NULL,
  current_key_hash BLOB NOT NULL CHECK (length(current_key_hash) = 32),
  key_revision INTEGER NOT NULL DEFAULT 0 CHECK (key_revision BETWEEN 0 AND 9007199254740991),
  key_state TEXT NOT NULL DEFAULT 'active' CHECK (key_state IN ('active', 'revoked')),
  CHECK (key_revision > 0 OR (current_key_hash = issued_key_hash AND key_state = 'active'))
) STRICT;

CREATE TABLE runtime_project_provision_control (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  state TEXT NOT NULL CHECK (state IN ('ready', 'paused')),
  manifest_sha256 TEXT NOT NULL CHECK (
    length(manifest_sha256) = 64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*'
  ),
  transition_id TEXT,
  CHECK (
    (state = 'ready' AND transition_id IS NULL) OR
    (state = 'paused' AND transition_id IS NOT NULL AND length(transition_id) BETWEEN 16 AND 128)
  )
) STRICT;
