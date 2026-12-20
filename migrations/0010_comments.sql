-- Timecoded comments on videos. A comment is always found through its file, so the key starts with the file
-- and needs no other index.
CREATE TABLE comments (
  id           TEXT    NOT NULL,
  file_id      TEXT    NOT NULL REFERENCES files (id) ON DELETE CASCADE,
  user_id      TEXT    REFERENCES user (id) ON DELETE SET NULL,   -- null once the account is gone
  written_as   TEXT    NOT NULL CHECK (written_as IN ('team', 'guest')),   -- what the author was then
  timecode_ms  INTEGER NOT NULL CHECK (timecode_ms >= 0),
  body         TEXT    NOT NULL,                                  -- plain text
  visibility   TEXT    NOT NULL DEFAULT 'all' CHECK (visibility IN ('all', 'team')),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (file_id, id)
) WITHOUT ROWID;
