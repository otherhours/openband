-- A thread is named by its original edition story. Repeated appearances keep
-- their original edition routes. Only a cited development enters the timeline.
CREATE TABLE daymark.thread_story (
    story_id BIGINT PRIMARY KEY REFERENCES daymark.story(id),
    thread_id BIGINT NOT NULL REFERENCES daymark.story(id),
    article_id BIGINT REFERENCES daymark.article(id)
);
CREATE INDEX thread_story_history ON daymark.thread_story(thread_id, story_id);
-- Identical lead articles in historical editions already provide a reliable
-- cross-day link. Only the earliest occurrence is a new development.
WITH earlier AS (
    SELECT st.id, sa.article_id, first_value(st.id) OVER (
        PARTITION BY sa.article_id ORDER BY st.day, st.id
    ) AS first_story_id
    FROM daymark.story st
    LEFT JOIN daymark.story_article sa ON sa.story_id = st.id AND sa.position = 1 AND NOT sa.is_background
)
INSERT INTO daymark.thread_story (story_id, thread_id, article_id)
SELECT id,
       CASE WHEN article_id IS NULL THEN id ELSE first_story_id END,
       CASE WHEN id = first_story_id THEN article_id END
FROM earlier;

CREATE TABLE daymark.thread_follow (
    thread_id BIGINT PRIMARY KEY REFERENCES daymark.story(id),
    seen_day TEXT NOT NULL,
    seen_story_id BIGINT NOT NULL REFERENCES daymark.story(id)
);
CREATE TABLE daymark.reading_position (
    article_id BIGINT PRIMARY KEY REFERENCES daymark.article(id),
    position DOUBLE PRECISION NOT NULL CHECK (position BETWEEN 0 AND 1),
    paragraph INTEGER CHECK (paragraph >= 0),
    paragraph_offset DOUBLE PRECISION CHECK (paragraph_offset BETWEEN 0 AND 1),
    updated_at TIMESTAMPTZ NOT NULL,
    CHECK ((paragraph IS NULL) = (paragraph_offset IS NULL))
);
CREATE INDEX reading_position_recent ON daymark.reading_position(updated_at DESC) WHERE position > 0 AND position < 1;
CREATE TABLE daymark.edition_decision (
    day TEXT NOT NULL REFERENCES daymark.edition(day),
    section TEXT NOT NULL CHECK (section IN ('edition', 'for-you')),
    item_id BIGINT NOT NULL,
    -- Keep an explicit cleared row so later imports cannot resurrect it.
    value TEXT NOT NULL CHECK (value IN ('', 'Read', 'Saved', 'Passed')),
    PRIMARY KEY(day, section, item_id)
);

DO $policies$
DECLARE
    name TEXT;
BEGIN
    FOREACH name IN ARRAY ARRAY['thread_story','thread_follow','reading_position','edition_decision'] LOOP
        EXECUTE format('ALTER TABLE daymark.%I ENABLE ROW LEVEL SECURITY', name);
        EXECUTE format('CREATE POLICY daymark_app_access ON daymark.%I FOR ALL TO daymark_app USING (true) WITH CHECK (true)', name);
    END LOOP;
END
$policies$;
GRANT SELECT, INSERT ON daymark.thread_story TO daymark_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON daymark.thread_follow TO daymark_app;
GRANT SELECT, INSERT, UPDATE ON daymark.reading_position, daymark.edition_decision TO daymark_app;
