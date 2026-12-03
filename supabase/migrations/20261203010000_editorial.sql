-- Editorial annotations belong to the dated issue. Already-published stories
-- retain their original coverage, with no retrospective labels.
ALTER TABLE daymark.article ADD COLUMN author text;

ALTER TABLE daymark.story_article
  ADD COLUMN question text,
  ADD COLUMN role text,
  ADD COLUMN contribution text,
  ADD COLUMN is_background boolean NOT NULL DEFAULT false;

CREATE TABLE daymark.edition_feature (
  day text PRIMARY KEY REFERENCES daymark.edition(day),
  article_id bigint UNIQUE NOT NULL REFERENCES daymark.article(id),
  minutes integer NOT NULL CHECK (minutes > 0),
  reason text NOT NULL
);
ALTER TABLE daymark.edition_feature ENABLE ROW LEVEL SECURITY;
CREATE POLICY edition_feature_access ON daymark.edition_feature
  FOR ALL TO daymark_app USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON daymark.edition_feature TO daymark_app;
