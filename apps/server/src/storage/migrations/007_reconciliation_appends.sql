DROP TRIGGER retention_accounting_event_insert;

-- An active scan verifies its original ID range. Account separately for
-- arrivals beyond its frontier (or inside the already scanned prefix).
CREATE TRIGGER retention_accounting_event_insert
AFTER INSERT ON events
BEGIN
  UPDATE retention_accounting
  SET logical_payload_bytes = logical_payload_bytes + NEW.compressed_payload_bytes,
      mutation_revision = mutation_revision + 1,
      reconciliation_revision = CASE
        WHEN reconciliation_cursor_id >= 0 AND reconciliation_revision = mutation_revision
          THEN mutation_revision + 1 ELSE reconciliation_revision END,
      reconciliation_payload_bytes = reconciliation_payload_bytes + CASE
        WHEN reconciliation_cursor_id >= 0 AND reconciliation_revision = mutation_revision
          AND (NEW.id > reconciliation_max_event_id OR NEW.id <= reconciliation_cursor_id)
          THEN NEW.compressed_payload_bytes ELSE 0 END
  WHERE singleton = 1;
  SELECT CASE WHEN changes() != 1
    THEN RAISE(ABORT, 'retention accounting singleton is unavailable') END;
END;
