-- Accounts (Better Auth): the tables mirror the Drizzle schema in src/worker/db.ts.
CREATE TABLE user (
  id              TEXT    PRIMARY KEY,
  name            TEXT    NOT NULL,
  email           TEXT    NOT NULL UNIQUE,        -- lowercase
  email_verified  INTEGER NOT NULL DEFAULT 0,
  image           TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  role            TEXT    NOT NULL DEFAULT 'guest' CHECK (role IN ('owner', 'member', 'guest')),
  banned          INTEGER NOT NULL DEFAULT 0,
  ban_reason      TEXT,
  ban_expires     INTEGER
);

CREATE TABLE session (
  id               TEXT    PRIMARY KEY,
  expires_at       INTEGER NOT NULL,
  token            TEXT    NOT NULL UNIQUE,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  ip_address       TEXT,
  user_agent       TEXT,
  user_id          TEXT    NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  impersonated_by  TEXT
);
CREATE INDEX session_user_id ON session (user_id);

CREATE TABLE account (
  id                        TEXT    PRIMARY KEY,
  account_id                TEXT    NOT NULL,
  provider_id               TEXT    NOT NULL,
  user_id                   TEXT    NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  access_token              TEXT,
  refresh_token             TEXT,
  id_token                  TEXT,
  access_token_expires_at   INTEGER,
  refresh_token_expires_at  INTEGER,
  scope                     TEXT,
  password                  TEXT,                 -- scrypt, '<salt>:<key>' in hex
  created_at                INTEGER NOT NULL,
  updated_at                INTEGER NOT NULL
);
CREATE INDEX account_user_id ON account (user_id);

CREATE TABLE verification (
  id          TEXT    PRIMARY KEY,
  identifier  TEXT    NOT NULL,
  value       TEXT    NOT NULL,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX verification_identifier ON verification (identifier);

-- Everything that exists before this migration was made by the one owner, so an instance in use gets its
-- owner account here. The Worker gives it OWNER_EMAIL at the next sign-in (ensureOwner in lib/auth.ts),
-- and creates the account itself on a fresh instance.
INSERT INTO user (id, name, email, created_at, updated_at, role)
SELECT 'owner', 'Owner', 'owner@klappe.invalid',
       CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'owner'
WHERE EXISTS (SELECT 1 FROM folders);

ALTER TABLE folders ADD COLUMN created_by_user_id TEXT REFERENCES user (id) ON DELETE SET NULL;
ALTER TABLE files ADD COLUMN uploaded_by_user_id TEXT REFERENCES user (id) ON DELETE SET NULL;
ALTER TABLE uploads ADD COLUMN uploaded_by_user_id TEXT REFERENCES user (id) ON DELETE SET NULL;

UPDATE folders SET created_by_user_id = 'owner';
UPDATE files SET uploaded_by_user_id = 'owner' WHERE uploaded_by_owner = 1;
UPDATE uploads SET uploaded_by_user_id = 'owner' WHERE by_owner = 1;

ALTER TABLE files DROP COLUMN uploaded_by_owner;
ALTER TABLE uploads DROP COLUMN by_owner;

ALTER TABLE settings DROP COLUMN session_epoch;
-- Feature switches the owner changed, as JSON { "<id>": true | false } (src/shared/features.ts).
ALTER TABLE settings ADD COLUMN features TEXT NOT NULL DEFAULT '{}';
