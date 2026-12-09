CREATE TABLE daymark.illustrated_edition (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  generated timestamptz NOT NULL,
  news jsonb NOT NULL CHECK (jsonb_typeof(news) = 'object'),
  watch jsonb NOT NULL CHECK (jsonb_typeof(watch) = 'object')
);

ALTER TABLE daymark.illustrated_edition ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON daymark.illustrated_edition FROM PUBLIC, daymark_app;
GRANT SELECT ON daymark.illustrated_edition TO daymark_app;
CREATE POLICY read_illustrated_edition ON daymark.illustrated_edition
  FOR SELECT TO daymark_app USING (true);
