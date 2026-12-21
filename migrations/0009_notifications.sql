-- Emails about new files. Who gets them: src/worker/lib/notifications.ts.
CREATE TABLE notification_prefs (
  user_id    TEXT    NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  folder_id  TEXT    REFERENCES folders (id) ON DELETE CASCADE,  -- NULL: the account's setting
  enabled    INTEGER NOT NULL
);
-- NULLs are distinct in a unique key, so the account's setting counts as folder ''.
CREATE UNIQUE INDEX notification_prefs_key ON notification_prefs (user_id, COALESCE(folder_id, ''));

-- Files one person is uploading into one folder, announced together.
CREATE TABLE notification_batches (
  id             TEXT    PRIMARY KEY,
  folder_id      TEXT    NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  uploader       TEXT    NOT NULL,               -- user id, or the browser of someone with the link
  origin         TEXT    NOT NULL,               -- for the links: the cron has no request to take it from
  last_file_at   INTEGER NOT NULL,
  retry_at       INTEGER,                        -- NULL: collects files; else closed, next try to send
  attempts       INTEGER NOT NULL DEFAULT 0,
  done_user_ids  TEXT    NOT NULL DEFAULT '[]'   -- JSON: who needs no further try
) WITHOUT ROWID;
CREATE UNIQUE INDEX notification_batches_open ON notification_batches (folder_id, uploader) WHERE retry_at IS NULL;

-- Nothing is announced any more for a person who was removed. uploader can be a browser, so no foreign key.
CREATE TRIGGER user_removed_notifications AFTER DELETE ON user
BEGIN
  DELETE FROM notification_batches WHERE uploader = OLD.id;
END;

ALTER TABLE files ADD COLUMN notification_batch_id TEXT;

-- Language of the emails ('en' or 'de'): the one the person last used Klappe in.
ALTER TABLE user ADD COLUMN locale TEXT;
