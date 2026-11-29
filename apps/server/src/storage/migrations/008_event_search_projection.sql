-- An inline CHECK on ADD COLUMN would scan all event payload rows at startup.
-- Existing events keep NULL. Validate subsequent projections when written.
ALTER TABLE events ADD COLUMN search_summary_json TEXT;

CREATE TRIGGER events_search_summary_insert
BEFORE INSERT ON events
WHEN NEW.search_summary_json IS NOT NULL AND NOT json_valid(NEW.search_summary_json)
BEGIN
  SELECT RAISE(ABORT, 'invalid event search summary JSON');
END;

CREATE TRIGGER events_search_summary_update
BEFORE UPDATE OF search_summary_json ON events
WHEN NEW.search_summary_json IS NOT NULL AND NOT json_valid(NEW.search_summary_json)
BEGIN
  SELECT RAISE(ABORT, 'invalid event search summary JSON');
END;
