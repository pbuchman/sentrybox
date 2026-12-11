CREATE TABLE operator_production_projects (
  project_id INTEGER PRIMARY KEY CHECK (project_id BETWEEN 1 AND 9007199254740991),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  scope_hash TEXT NOT NULL CHECK (length(scope_hash) = 64),
  operation_id TEXT UNIQUE,
  key_id INTEGER UNIQUE REFERENCES project_ingest_keys(id) ON DELETE RESTRICT,
  active_hash BLOB CHECK (length(active_hash) = 32),
  state TEXT NOT NULL CHECK (state IN ('reserved', 'active', 'disabled')),
  CHECK (
    (state = 'reserved' AND operation_id IS NULL AND key_id IS NULL AND active_hash IS NULL)
    OR
    (state IN ('active', 'disabled') AND operation_id IS NOT NULL AND length(operation_id) = 36 AND key_id IS NOT NULL AND active_hash IS NOT NULL)
  )
) STRICT;
