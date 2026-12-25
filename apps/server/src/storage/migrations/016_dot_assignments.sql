-- Preserve human history even when retention has already removed an issue.
-- No claim material, scheduling data or executable queue survives the cutover.
CREATE TABLE dot_legacy_archive (
  kind TEXT NOT NULL CHECK (kind IN ('task', 'delivery')),
  original_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id INTEGER NOT NULL,
  history_json TEXT NOT NULL CHECK (json_valid(history_json)),
  PRIMARY KEY (kind, original_id)
) STRICT;
CREATE INDEX idx_dot_archive_issue ON dot_legacy_archive(issue_id);

INSERT INTO dot_legacy_archive
SELECT 'task', id, project_id, issue_id,
  json_object('environment', environment, 'generation', generation,
    'eventRowId', event_row_id, 'eventId', event_id, 'revision', revision,
    'status', status, 'requestedBy', requested_by, 'requestedAt', requested_at,
    'updatedAt', updated_at, 'instructions', instructions, 'message', message)
FROM agent_tasks;

INSERT INTO dot_legacy_archive
SELECT 'delivery', d.position, t.project_id, t.issue_id,
  json_object('deliveryId', d.delivery_id, 'taskId', d.task_id, 'taskRevision', d.task_revision,
    'occurrenceCount', d.occurrence_count, 'previewedAt', d.previewed_at, 'status', d.status,
    'gmailId', d.gmail_id, 'sentAt', d.sent_at, 'reason', d.reason)
FROM agent_mail_deliveries d JOIN agent_tasks t ON t.id = d.task_id;

-- Abort the migration transaction if either history is incomplete.
CREATE TEMP TABLE dot_archive_check (
  complete INTEGER NOT NULL CHECK (complete = 1)
) STRICT;
INSERT INTO dot_archive_check
SELECT (SELECT count(*) FROM agent_tasks) =
       (SELECT count(*) FROM dot_legacy_archive WHERE kind = 'task')
   AND (SELECT count(*) FROM agent_mail_deliveries) =
       (SELECT count(*) FROM dot_legacy_archive WHERE kind = 'delivery');
DROP TABLE temp.dot_archive_check;

DROP TRIGGER agent_mail_task_changed;
DROP TRIGGER agent_mail_project_disabled;
DROP TABLE agent_mail_deliveries;
DROP TABLE agent_tasks;

-- Like the archive, this record survives evidence expiry. Permanent issue
-- deletion explicitly erases both histories in the issue write transaction.
CREATE TABLE dot_assignments (
  -- The client replay key can be reused after erasure. Only the server
  -- chooses the independent reference carried in mail.
  id TEXT PRIMARY KEY COLLATE NOCASE CHECK (
    length(id) = 36 AND id GLOB '????????-????-4???-[89abAB]???-????????????'
    AND length(replace(id, '-', '')) = 32 AND id NOT GLOB '*[^0-9a-fA-F-]*'
  ),
  assignment_id TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (
    length(assignment_id) = 36 AND assignment_id GLOB '????????-????-4???-[89abAB]???-????????????'
    AND length(replace(assignment_id, '-', '')) = 32 AND assignment_id NOT GLOB '*[^0-9a-fA-F-]*'
  ),
  owner_key TEXT NOT NULL CHECK (length(owner_key) = 43),
  binding_version INTEGER NOT NULL CHECK (binding_version > 0),
  recipient_version INTEGER NOT NULL CHECK (recipient_version > 0),
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  environment TEXT NOT NULL CHECK (length(environment) > 0),
  issue_id INTEGER NOT NULL CHECK (issue_id > 0),
  generation INTEGER NOT NULL CHECK (generation > 0),
  event_row_id INTEGER NOT NULL CHECK (event_row_id > 0),
  event_id TEXT NOT NULL CHECK (length(event_id) > 0),
  instructions TEXT CHECK (length(instructions) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'unknown' CHECK (outcome IN ('unknown', 'accepted', 'rejected')),
  sent_at TEXT,
  CHECK ((outcome = 'accepted') = (sent_at IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX idx_dot_assignment_generation
  ON dot_assignments(project_id, issue_id, generation) WHERE outcome IN ('unknown', 'accepted');
CREATE INDEX idx_dot_assignment_issue ON dot_assignments(issue_id);
CREATE INDEX idx_dot_assignment_sent
  ON dot_assignments(owner_key, recipient_version, sent_at) WHERE outcome = 'accepted';
