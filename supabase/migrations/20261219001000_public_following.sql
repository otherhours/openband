-- Add optional link-only chronological stream for followed outlets.
-- Nullable so existing editions stay readable until the next publish.
ALTER TABLE daymark.public_edition
  ADD COLUMN IF NOT EXISTS following jsonb
  CHECK (following IS NULL OR following->>'format' IS NOT DISTINCT FROM 'openband-following-v1');
