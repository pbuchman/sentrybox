-- Issues and events have AUTOINCREMENT row IDs. Keep both identities after
-- retention without retaining a copy of the title or payload. Permanent
-- deletion removes all task history in the issue repository transaction.
CREATE TABLE agent_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (length(environment) > 0),
  issue_id INTEGER NOT NULL CHECK (issue_id > 0),
  generation INTEGER NOT NULL CHECK (generation > 0),
  event_row_id INTEGER NOT NULL CHECK (event_row_id > 0),
  event_id TEXT NOT NULL CHECK (length(event_id) > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'in_progress', 'blocked', 'deployed', 'cancelled')),
  requested_by TEXT NOT NULL CHECK (length(requested_by) > 0),
  requested_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  instructions TEXT CHECK (length(instructions) BETWEEN 1 AND 2000),
  message TEXT CHECK (length(message) BETWEEN 1 AND 2000),
  installation TEXT,
  claim_digest BLOB,
  lease_until TEXT,
  CHECK (
    (status = 'in_progress' AND installation IS NOT NULL AND claim_digest IS NOT NULL
      AND length(claim_digest) = 32 AND lease_until IS NOT NULL)
    OR
    (status <> 'in_progress' AND installation IS NULL AND claim_digest IS NULL AND lease_until IS NULL)
  ),
  CHECK (status <> 'blocked' OR message IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX idx_agent_tasks_active ON agent_tasks(issue_id)
  WHERE status IN ('queued', 'in_progress', 'blocked');
CREATE INDEX idx_agent_tasks_issue ON agent_tasks(issue_id, generation, id);
CREATE INDEX idx_agent_tasks_project ON agent_tasks(project_id, id);
