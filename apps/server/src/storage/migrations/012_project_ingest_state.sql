CREATE TABLE project_ingest_state (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('unknown', 'waiting', 'received'))
) STRICT;

INSERT INTO project_ingest_state(project_id, state)
SELECT p.id, CASE WHEN EXISTS (
  SELECT 1 FROM events e WHERE e.project_id = p.id
) THEN 'received' ELSE 'unknown' END
FROM projects p;

CREATE TRIGGER project_ingest_waiting AFTER INSERT ON projects
BEGIN
  INSERT INTO project_ingest_state(project_id, state) VALUES (NEW.id, 'waiting');
END;

CREATE TRIGGER project_ingest_received AFTER INSERT ON events
BEGIN
  UPDATE project_ingest_state SET state = 'received'
  WHERE project_id = NEW.project_id AND state <> 'received';
END;
