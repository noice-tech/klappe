-- Klappe initial schema.
-- Conventions:
--   * All timestamps are INTEGER Unix epoch MILLISECONDS. Application code always binds `now`
--     explicitly (testable); triggers fall back to the SQLite clock only for bookkeeping columns.
--   * Hashes are lowercase hex strings; crc32 is an unsigned 32-bit INTEGER.
--   * IDs are TEXT produced by src/shared/ids.ts (newId()).
--   * Byte counters on `folders` are maintained ONLY by the triggers below. Application code never
--     writes used_bytes / reserved_bytes / file_count directly.
--   * Errors raised by triggers start with 'KLAPPE_' so the Worker can map them to API error codes.

-- D1 enforces foreign keys by default (no PRAGMA needed).

-- ---------------------------------------------------------------------------------------------
-- settings: exactly one row (id = 1)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE settings (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  studio_name          TEXT    NOT NULL DEFAULT '',
  accent_color         TEXT    NOT NULL DEFAULT '#b4532a' CHECK (accent_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  logo_r2_key          TEXT,                       -- 'branding/logo-<id>' or NULL
  logo_content_type    TEXT,                       -- image/png | image/jpeg | image/webp (no SVG: it could run script)
  default_expiry_days  INTEGER DEFAULT 30 CHECK (default_expiry_days IS NULL OR default_expiry_days BETWEEN 1 AND 3650), -- NULL = never
  default_quota_bytes  INTEGER NOT NULL DEFAULT 500000000000  CHECK (default_quota_bytes > 0),   -- 500 GB
  instance_cap_bytes   INTEGER NOT NULL DEFAULT 2000000000000 CHECK (instance_cap_bytes > 0),    -- 2 TB
  zip_timezone         TEXT    NOT NULL DEFAULT 'Europe/Berlin', -- IANA zone for DOS timestamps in ZIPs
  session_epoch        INTEGER NOT NULL DEFAULT 1, -- bump to invalidate all owner sessions
  updated_at           INTEGER NOT NULL DEFAULT 0
);
INSERT INTO settings (id) VALUES (1);

-- ---------------------------------------------------------------------------------------------
-- folders: one transfer folder = one private link
-- ---------------------------------------------------------------------------------------------
CREATE TABLE folders (
  id                TEXT    PRIMARY KEY,
  code              TEXT    NOT NULL UNIQUE CHECK (length(code) = 12), -- link credential, see src/shared/ids.ts
  name              TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  slug              TEXT    NOT NULL DEFAULT '',   -- decorative, derived from name (src/shared/slug.ts)
  show_slug         INTEGER NOT NULL DEFAULT 1 CHECK (show_slug IN (0, 1)),
  expires_at        INTEGER,                       -- NULL = never expires
  quota_bytes       INTEGER NOT NULL CHECK (quota_bytes > 0),
  used_bytes        INTEGER NOT NULL DEFAULT 0,    -- sum(files.size)            (trigger-maintained)
  reserved_bytes    INTEGER NOT NULL DEFAULT 0,    -- sum(uploads.size)          (trigger-maintained)
  file_count        INTEGER NOT NULL DEFAULT 0,    -- count(files)               (trigger-maintained)
  created_at        INTEGER NOT NULL,
  last_activity_at  INTEGER NOT NULL
);
CREATE INDEX folders_expires_at ON folders (expires_at) WHERE expires_at IS NOT NULL;
-- No index on last_activity_at: the table is small and the column is bumped often (each index
-- entry is an extra D1 "row written", and Free allows 100k rows written per day).

-- ---------------------------------------------------------------------------------------------
-- files: completed, downloadable files only
-- ---------------------------------------------------------------------------------------------
CREATE TABLE files (
  id                 TEXT    PRIMARY KEY,
  folder_id          TEXT    NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  path               TEXT    NOT NULL,             -- canonical relative path (src/shared/paths.ts)
  path_fold          TEXT    NOT NULL,             -- foldPath(path): case-insensitive uniqueness key
  size               INTEGER NOT NULL CHECK (size >= 0),
  sha256             TEXT    NOT NULL CHECK (length(sha256) = 64),
  crc32              INTEGER NOT NULL CHECK (crc32 BETWEEN 0 AND 4294967295),
  last_modified      INTEGER NOT NULL,             -- client File.lastModified (ms). IMMUTABLE (ZIP determinism)
  part_size          INTEGER NOT NULL CHECK (part_size > 0),               -- copied from the session
  first_part_sha256  TEXT    NOT NULL CHECK (length(first_part_sha256) = 64), -- reselection fingerprint
  last_part_sha256   TEXT    NOT NULL CHECK (length(last_part_sha256) = 64),
  r2_key             TEXT    NOT NULL UNIQUE,
  uploaded_by_owner  INTEGER NOT NULL DEFAULT 0 CHECK (uploaded_by_owner IN (0, 1)),
  renamed_from       TEXT,                         -- client path that collided, when renamed
  created_at         INTEGER NOT NULL,
  UNIQUE (folder_id, path_fold)                    -- implies UNIQUE (folder_id, path)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------------------------
-- uploads: incomplete upload sessions (server is the authority on progress)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE uploads (
  id                 TEXT    PRIMARY KEY,
  folder_id          TEXT    NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  path               TEXT    NOT NULL,             -- assigned target path (reserved; unique across files+uploads)
  path_fold          TEXT    NOT NULL,             -- foldPath(path)
  client_path        TEXT    NOT NULL,             -- path the client asked for (resume discovery)
  size               INTEGER NOT NULL CHECK (size >= 0),
  last_modified      INTEGER NOT NULL,
  part_size          INTEGER NOT NULL CHECK (part_size > 0),
  part_count         INTEGER NOT NULL CHECK (part_count BETWEEN 1 AND 10000),
  first_part_sha256  TEXT    NOT NULL CHECK (length(first_part_sha256) = 64),
  last_part_sha256   TEXT    NOT NULL CHECK (length(last_part_sha256) = 64),
  sha256             TEXT    CHECK (sha256 IS NULL OR length(sha256) = 64), -- whole file, when known
  crc32              INTEGER CHECK (crc32 IS NULL OR crc32 BETWEEN 0 AND 4294967295),
  r2_key             TEXT    NOT NULL,             -- r2Keys.file(folder_id, id); derived from id, so no index
  r2_upload_id       TEXT,                         -- NULL when part_count = 1 (single R2 put)
  by_owner           INTEGER NOT NULL DEFAULT 0 CHECK (by_owner IN (0, 1)),
  status             TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
  done_parts         INTEGER NOT NULL DEFAULT 0,   -- trigger-maintained
  done_bytes         INTEGER NOT NULL DEFAULT 0,   -- trigger-maintained
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,             -- last progress (part done via trigger, resume init)
  UNIQUE (folder_id, path_fold)
) WITHOUT ROWID;
-- No further indexes: resume discovery and the cron's idle scan read a small table, and every index
-- entry costs one more D1 row written per insert/update/delete.

-- ---------------------------------------------------------------------------------------------
-- upload_parts: per-part state. 'pending' = a request is streaming this part right now (claim).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE upload_parts (
  upload_id     TEXT    NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
  part_number   INTEGER NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
  state         TEXT    NOT NULL CHECK (state IN ('pending', 'done')),
  claim         TEXT,                              -- random token of the request holding 'pending'
  claim_client  TEXT,                              -- X-Upload-Client of that request (same-client takeover)
  claimed_at    INTEGER,
  sha256        TEXT    NOT NULL CHECK (length(sha256) = 64),
  size          INTEGER NOT NULL CHECK (size >= 0),
  etag          TEXT,                              -- R2 part etag (NULL for single-part uploads)
  completed_at  INTEGER,
  PRIMARY KEY (upload_id, part_number)
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------------------------
-- r2_deletions: work queue for the cron (object deletes and multipart aborts)
-- Rows are processed only after a grace period so late writers land first.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE r2_deletions (
  id            INTEGER PRIMARY KEY,               -- no AUTOINCREMENT (sqlite_sequence = extra row write)
  r2_key        TEXT    NOT NULL,
  r2_upload_id  TEXT,                              -- NOT NULL → abort multipart upload; NULL → delete object
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

-- ---------------------------------------------------------------------------------------------
-- folder_purges: a deleted folder's R2 prefix 'f/<folder_id>/' is deleted by listing it (cron),
-- instead of queueing one r2_deletions row per file (saves D1 writes on big folders).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE folder_purges (
  folder_id     TEXT    PRIMARY KEY,
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
) WITHOUT ROWID;

-- ---------------------------------------------------------------------------------------------
-- rate_limits: fixed-window failure counters (login, unknown link codes)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE rate_limits (
  key           TEXT    PRIMARY KEY,               -- '<scope>:<hashed client key>'
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
) WITHOUT ROWID;

-- =============================================================================================
-- Triggers: path reservation
-- =============================================================================================
CREATE TRIGGER uploads_path_free BEFORE INSERT ON uploads
WHEN EXISTS (SELECT 1 FROM files WHERE folder_id = NEW.folder_id AND path_fold = NEW.path_fold)
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_PATH_TAKEN');
END;

CREATE TRIGGER files_path_free BEFORE INSERT ON files
WHEN EXISTS (SELECT 1 FROM uploads WHERE folder_id = NEW.folder_id AND path_fold = NEW.path_fold)
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_PATH_TAKEN');
END;

-- =============================================================================================
-- Triggers: quota (reservations for incomplete uploads count against quota)
-- =============================================================================================
CREATE TRIGGER uploads_quota_folder BEFORE INSERT ON uploads
WHEN (SELECT used_bytes + reserved_bytes + NEW.size > quota_bytes FROM folders WHERE id = NEW.folder_id)
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_QUOTA_FOLDER');
END;

CREATE TRIGGER uploads_quota_instance BEFORE INSERT ON uploads
WHEN (SELECT COALESCE(SUM(used_bytes + reserved_bytes), 0) FROM folders) + NEW.size
     > (SELECT instance_cap_bytes FROM settings WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_QUOTA_INSTANCE');
END;

CREATE TRIGGER uploads_reserve AFTER INSERT ON uploads
BEGIN
  UPDATE folders SET reserved_bytes = reserved_bytes + NEW.size WHERE id = NEW.folder_id;
END;

CREATE TRIGGER uploads_release AFTER DELETE ON uploads
BEGIN
  UPDATE folders SET reserved_bytes = reserved_bytes - OLD.size WHERE id = OLD.folder_id;
  -- Abandoned/cancelled (not completed) sessions: free the R2 side via the cron queue.
  -- Multipart aborts are always queued (a prefix purge cannot see in-progress multipart uploads);
  -- single-part objects of a folder being purged are covered by the prefix purge.
  INSERT INTO r2_deletions (r2_key, r2_upload_id, created_at)
  SELECT OLD.r2_key, OLD.r2_upload_id, CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE OLD.status <> 'completed'
    AND (OLD.r2_upload_id IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM folder_purges WHERE folder_id = OLD.folder_id));
END;

CREATE TRIGGER files_add AFTER INSERT ON files
BEGIN
  UPDATE folders SET used_bytes = used_bytes + NEW.size, file_count = file_count + 1
  WHERE id = NEW.folder_id;
END;

CREATE TRIGGER files_remove AFTER DELETE ON files
BEGIN
  UPDATE folders SET used_bytes = used_bytes - OLD.size, file_count = file_count - 1
  WHERE id = OLD.folder_id;
  INSERT INTO r2_deletions (r2_key, r2_upload_id, created_at)
  SELECT OLD.r2_key, NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE NOT EXISTS (SELECT 1 FROM folder_purges WHERE folder_id = OLD.folder_id);
END;

-- Deleting a folder queues ONE prefix purge; BEFORE DELETE runs before the cascades, so the
-- files_remove / uploads_release triggers above already see it.
CREATE TRIGGER folders_purge BEFORE DELETE ON folders
BEGIN
  INSERT OR IGNORE INTO folder_purges (folder_id, created_at)
  VALUES (OLD.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
END;

-- =============================================================================================
-- Triggers: part progress counters
-- =============================================================================================
-- updated_at is set here (from the part's completed_at) so a part costs ONE uploads row write.
CREATE TRIGGER upload_parts_done_insert AFTER INSERT ON upload_parts
WHEN NEW.state = 'done'
BEGIN
  UPDATE uploads SET done_parts = done_parts + 1, done_bytes = done_bytes + NEW.size,
                     updated_at = COALESCE(NEW.completed_at, updated_at)
  WHERE id = NEW.upload_id;
END;

CREATE TRIGGER upload_parts_done_update AFTER UPDATE OF state ON upload_parts
WHEN NEW.state = 'done' AND OLD.state <> 'done'
BEGIN
  UPDATE uploads SET done_parts = done_parts + 1, done_bytes = done_bytes + NEW.size,
                     updated_at = COALESCE(NEW.completed_at, updated_at)
  WHERE id = NEW.upload_id;
END;
