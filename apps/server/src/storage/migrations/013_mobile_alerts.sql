CREATE TABLE mobile_alerts (
  position INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  project_id INTEGER NOT NULL,
  issue_id INTEGER NOT NULL,
  event_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK (generation > 0),
  environment TEXT NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('created','regressed')),
  received_at TEXT NOT NULL,
  UNIQUE (issue_id,generation),
  FOREIGN KEY (issue_id,project_id) REFERENCES issues(id,project_id) ON DELETE CASCADE
) STRICT;
CREATE INDEX mobile_alerts_received ON mobile_alerts (received_at,position);
