-- The illustrated feed uses independent story and publisher IDs. Keep the
-- published item itself so a bookmark still opens after tomorrow's edition.
CREATE TABLE daymark.illustrated_bookmark (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('story', 'article')),
  item jsonb NOT NULL CHECK (jsonb_typeof(item) = 'object' AND item->>'id' = id),
  saved timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE daymark.illustrated_bookmark ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON daymark.illustrated_bookmark FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON daymark.illustrated_bookmark TO daymark_app;
CREATE POLICY illustrated_bookmark_access ON daymark.illustrated_bookmark
  FOR ALL TO daymark_app USING (true) WITH CHECK (true);
