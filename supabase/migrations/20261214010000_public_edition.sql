-- Start empty. Never backfill from an illustrated edition or a bookmark.
CREATE TABLE daymark.public_edition (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  generated timestamptz NOT NULL,
  news jsonb NOT NULL CHECK (news->>'format' IS NOT DISTINCT FROM 'openband-public-v1'),
  watch jsonb NOT NULL CHECK (jsonb_typeof(watch) = 'object')
);

ALTER TABLE daymark.public_edition ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON daymark.public_edition FROM PUBLIC, daymark_app;
GRANT SELECT ON daymark.public_edition TO daymark_app;
CREATE POLICY read_public_edition ON daymark.public_edition
  FOR SELECT TO daymark_app USING (true);
