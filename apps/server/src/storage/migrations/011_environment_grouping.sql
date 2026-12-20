-- Derive the scope from retained events, never from potentially stale facets.
-- A NULL scope denotes a mixed issue. Refuse missing or inconsistent history
-- before deleting anything. The migration runner reads and drops this table.
CREATE TEMP TABLE issue_scopes_011 (
  issue_id INTEGER PRIMARY KEY,
  environment TEXT,
  event_count INTEGER NOT NULL,
  consistent_v1_group INTEGER NOT NULL CHECK (consistent_v1_group = 1)
) STRICT;

INSERT INTO issue_scopes_011
SELECT i.id,
       CASE WHEN MIN(e.environment) = MAX(e.environment) THEN MIN(e.environment) END,
       COUNT(e.id),
       i.fingerprint_version = 1 AND i.fingerprint NOT GLOB '*[^0-9a-f]*'
         AND COUNT(e.id) = i.occurrence_count
         AND MIN(e.project_id = i.project_id AND e.fingerprint_version = 1
                 AND e.fingerprint = i.fingerprint)
FROM issues AS i LEFT JOIN events AS e ON e.issue_id = i.id
GROUP BY i.id;

-- Let the existing cascades remove dependent rows and account for payload bytes.
DELETE FROM issues
WHERE id IN (SELECT issue_id FROM issue_scopes_011 WHERE environment IS NULL);

-- Compute the digest once per remaining issue. Keep IDs, generations, timestamps,
-- occurrence payloads and immutable webhook deliveries intact.
UPDATE issues
SET fingerprint_version = 2,
    fingerprint = environment_fingerprint_v2(fingerprint, s.environment),
    fingerprint_explanation_json = json_insert(fingerprint_explanation_json, '$[#]', 'environment')
FROM issue_scopes_011 AS s
WHERE issues.id = s.issue_id;

UPDATE events
SET fingerprint_version = 2,
    fingerprint = (SELECT fingerprint FROM issues WHERE id = events.issue_id);
