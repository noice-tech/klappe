-- Sharing a folder with people by email. Owners and team members need no row: they can open every folder.
CREATE TABLE folder_access (
  folder_id           TEXT    NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  user_id             TEXT    NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  role                TEXT    NOT NULL CHECK (role IN ('view', 'upload')),
  invited_by_user_id  TEXT    REFERENCES user (id) ON DELETE SET NULL,
  created_at          INTEGER NOT NULL,
  PRIMARY KEY (folder_id, user_id)
) WITHOUT ROWID;
CREATE INDEX folder_access_user_id ON folder_access (user_id);

-- The one open invite of a person to a folder. Taking the access away takes the invite with it.
CREATE TABLE folder_invites (
  folder_id   TEXT    NOT NULL,
  user_id     TEXT    NOT NULL,
  token_hash  TEXT    NOT NULL UNIQUE,            -- SHA-256, hex
  emailed     INTEGER NOT NULL,                   -- 0: whoever invited has the link and sends it
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (folder_id, user_id),
  FOREIGN KEY (folder_id, user_id) REFERENCES folder_access (folder_id, user_id) ON DELETE CASCADE
) WITHOUT ROWID;

-- New folders open only for people with access. Links that exist already keep working.
ALTER TABLE folders ADD COLUMN anyone_with_link INTEGER NOT NULL DEFAULT 0;
UPDATE folders SET anyone_with_link = 1;

-- The name someone with the link typed. Nobody checks it.
ALTER TABLE files ADD COLUMN uploader_name TEXT;
ALTER TABLE uploads ADD COLUMN uploader_name TEXT;

-- Whether the account was ever signed in to. It limits what an invite link
-- that was not emailed can do (src/worker/lib/invites.ts).
ALTER TABLE user ADD COLUMN signed_in INTEGER NOT NULL DEFAULT 0;
UPDATE user SET signed_in = 1;
