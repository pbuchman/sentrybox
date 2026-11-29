-- Existing events retain NULL and are decoded only when their page is read.
ALTER TABLE events ADD COLUMN search_summary_json TEXT
  CHECK (search_summary_json IS NULL OR json_valid(search_summary_json));
