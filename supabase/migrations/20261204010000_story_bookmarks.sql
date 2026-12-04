CREATE TABLE daymark.story_bookmark (
  story_id bigint PRIMARY KEY REFERENCES daymark.story(id) ON DELETE CASCADE,
  saved timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE daymark.story_bookmark ENABLE ROW LEVEL SECURITY;
CREATE POLICY story_bookmark_access ON daymark.story_bookmark
  FOR ALL TO daymark_app USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON daymark.story_bookmark TO daymark_app;
