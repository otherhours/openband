CREATE TABLE daymark.reader_preference (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  fewer_deals boolean NOT NULL DEFAULT false
);
INSERT INTO daymark.reader_preference DEFAULT VALUES;
ALTER TABLE daymark.reader_preference ENABLE ROW LEVEL SECURITY;
CREATE POLICY reader_preference_access ON daymark.reader_preference
  FOR ALL TO daymark_app USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE (fewer_deals) ON daymark.reader_preference TO daymark_app;
