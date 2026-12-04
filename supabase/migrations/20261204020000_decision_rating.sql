-- NULL preserves the distinction between old unrated decisions and an explicit neutral rating.
ALTER TABLE daymark.edition_decision ADD COLUMN rating SMALLINT CHECK (rating IN (-1, 0, 1));

-- A zero row records a deliberate neutral response. Deleting the row still clears a rating.
ALTER TABLE daymark.feedback DROP CONSTRAINT feedback_value_check,
  ADD CONSTRAINT feedback_value_check CHECK (value IN (-1, 0, 1));
