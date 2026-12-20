-- Team members and roles: user.role stays the only place that says who is an owner or a team member.

-- The one open invite of a person to the team. The person keeps the role guest until the invite is used.
CREATE TABLE team_invites (
  user_id             TEXT    PRIMARY KEY REFERENCES user (id) ON DELETE CASCADE,
  role                TEXT    NOT NULL CHECK (role IN ('owner', 'member')),
  token_hash          TEXT    NOT NULL UNIQUE,    -- SHA-256, hex
  emailed             INTEGER NOT NULL,           -- 0: whoever invited has the link and sends it
  invited_by_user_id  TEXT    NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  expires_at          INTEGER NOT NULL,
  created_at          INTEGER NOT NULL
) WITHOUT ROWID;

-- At least one owner always remains, whoever writes and however many do so at once.
CREATE TRIGGER user_last_owner_role BEFORE UPDATE OF role ON user
WHEN OLD.role = 'owner' AND NEW.role <> 'owner'
  AND (SELECT COUNT(*) FROM user WHERE role = 'owner') = 1
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_LAST_OWNER');
END;

CREATE TRIGGER user_last_owner_delete BEFORE DELETE ON user
WHEN OLD.role = 'owner' AND (SELECT COUNT(*) FROM user WHERE role = 'owner') = 1
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_LAST_OWNER');
END;

-- Who made this invite. An emailed one stays when they are gone, its link is only in the guest's mailbox.
ALTER TABLE folder_invites ADD COLUMN invited_by_user_id TEXT REFERENCES user (id) ON DELETE SET NULL;

-- A new role settles every open invite of this person, and the invites of somebody who is no owner any more
-- end with that, also the links to folders that they copied: whoever has one can open a guest's account.
-- The team opens every folder, so its members have no access of their own: whoever becomes a guest again
-- starts without any folder.
CREATE TRIGGER user_role_changed AFTER UPDATE OF role ON user
BEGIN
  DELETE FROM team_invites
  WHERE user_id = NEW.id OR (invited_by_user_id = NEW.id AND NEW.role <> 'owner');
  DELETE FROM folder_invites
  WHERE invited_by_user_id = NEW.id AND emailed = 0 AND NEW.role <> 'owner';
  DELETE FROM folder_access WHERE user_id = NEW.id AND NEW.role <> 'guest';
END;

CREATE TRIGGER user_deleted_invites BEFORE DELETE ON user
BEGIN
  DELETE FROM folder_invites WHERE invited_by_user_id = OLD.id AND emailed = 0;
END;

-- Whether the uploader was on the team or a guest at that time; NULL for someone with the link. It outlives
-- the account (uploaded_by_user_id becomes NULL then), so removing a person needs no extra writes.
ALTER TABLE files ADD COLUMN uploaded_as TEXT CHECK (uploaded_as IN ('team', 'guest'));
ALTER TABLE uploads ADD COLUMN uploaded_as TEXT CHECK (uploaded_as IN ('team', 'guest'));

UPDATE files SET uploaded_as =
  (SELECT CASE role WHEN 'guest' THEN 'guest' ELSE 'team' END FROM user WHERE id = uploaded_by_user_id)
WHERE uploaded_by_user_id IS NOT NULL;
UPDATE uploads SET uploaded_as =
  (SELECT CASE role WHEN 'guest' THEN 'guest' ELSE 'team' END FROM user WHERE id = uploaded_by_user_id)
WHERE uploaded_by_user_id IS NOT NULL;

-- Who last changed the folder itself (name, expiry, link, ...), NULL when nobody did or the account is gone;
-- updated_at tells these apart.
ALTER TABLE folders ADD COLUMN updated_by_user_id TEXT REFERENCES user (id) ON DELETE SET NULL;
ALTER TABLE folders ADD COLUMN updated_at INTEGER;

-- Marks the OWNER_PASSWORD that ended with the role of the owner it signed in (src/worker/lib/team.ts).
ALTER TABLE settings ADD COLUMN retired_owner_password TEXT;
