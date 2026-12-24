-- Proof of an explicit decision. Neither a message copy nor an OAuth credential.
CREATE TABLE agent_mail_deliveries (
  position INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id TEXT NOT NULL UNIQUE CHECK(length(delivery_id)=36),
  task_id INTEGER NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  task_revision INTEGER NOT NULL CHECK(task_revision > 0),
  owner_key TEXT NOT NULL CHECK(length(owner_key)=43),
  binding_version INTEGER NOT NULL CHECK(binding_version > 0),
  occurrence_count INTEGER NOT NULL CHECK(occurrence_count > 0),
  previewed_at TEXT NOT NULL,
  template_version INTEGER NOT NULL CHECK(template_version > 0),
  digest TEXT NOT NULL CHECK(length(digest)=64),
  status TEXT NOT NULL CHECK(status IN ('pending','sending','accepted','unknown','rejected','held')),
  attempt INTEGER NOT NULL DEFAULT 1 CHECK(attempt BETWEEN 1 AND 9007199254740991),
  limit_retries INTEGER NOT NULL DEFAULT 0 CHECK(limit_retries BETWEEN 0 AND 2),
  lease_owner TEXT,
  lease_until TEXT,
  next_attempt_at TEXT,
  gmail_id TEXT,
  sent_at TEXT,
  reason TEXT CHECK(length(reason) BETWEEN 1 AND 48 AND reason NOT GLOB '*[^a-z_]*'),
  UNIQUE(task_id,task_revision,binding_version),
  CHECK((status='sending')=(lease_owner IS NOT NULL)),
  CHECK((status='sending')=(lease_until IS NOT NULL)),
  CHECK((status='pending')=(next_attempt_at IS NOT NULL)),
  CHECK((status='accepted')=(gmail_id IS NOT NULL)),
  CHECK((status='accepted')=(sent_at IS NOT NULL))
) STRICT;
CREATE INDEX idx_agent_mail_task ON agent_mail_deliveries(task_id,owner_key,position);
CREATE INDEX idx_agent_mail_due ON agent_mail_deliveries(next_attempt_at,position) WHERE status='pending';
CREATE INDEX idx_agent_mail_leases ON agent_mail_deliveries(lease_until) WHERE status='sending';

-- In-flight calls must still record their actual result. A new task revision
-- (including a machine claim or cancellation) never inherits a pending send.
CREATE TRIGGER agent_mail_task_changed AFTER UPDATE OF revision,status ON agent_tasks
WHEN NEW.revision<>OLD.revision OR NEW.status<>OLD.status
BEGIN
  UPDATE agent_mail_deliveries SET status='held',reason='task_changed',next_attempt_at=NULL
  WHERE task_id=NEW.id AND status='pending';
END;

-- Even a brief disablement withdraws approval. For a live claim, invalidate
-- preflight but preserve its lease so a response already in flight can win.
CREATE TRIGGER agent_mail_project_disabled AFTER UPDATE OF enabled ON projects
WHEN OLD.enabled=1 AND NEW.enabled=0
BEGIN
  UPDATE agent_mail_deliveries SET reason='issue_unavailable',next_attempt_at=NULL,
    status=CASE status WHEN 'pending' THEN 'held' ELSE status END
  WHERE status IN ('pending','sending')
    AND task_id IN (SELECT id FROM agent_tasks WHERE project_id=NEW.id);
END;
