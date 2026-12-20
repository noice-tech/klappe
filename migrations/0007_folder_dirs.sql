-- Folders inside a transfer folder are part of the file paths. folder_dirs holds the ones that have to
-- exist without files: created by someone, or left empty when their last file was moved or deleted.
CREATE TABLE folder_dirs (
  folder_id  TEXT NOT NULL REFERENCES folders (id) ON DELETE CASCADE,
  path       TEXT NOT NULL,                        -- canonical relative path (src/shared/paths.ts)
  path_fold  TEXT NOT NULL,                        -- foldPath(path)
  PRIMARY KEY (folder_id, path_fold)
) WITHOUT ROWID;

-- Lets a D1 batch check something and roll back as a whole: inserting an error here raises it. Nothing is
-- stored (src/worker/lib/dirs.ts).
CREATE VIEW folder_checks AS SELECT NULL AS error WHERE 0;

CREATE TRIGGER folder_checks_fail INSTEAD OF INSERT ON folder_checks
BEGIN
  SELECT RAISE(ABORT, 'KLAPPE_PATH_TAKEN') WHERE NEW.error = 'PATH_TAKEN';
  SELECT RAISE(ABORT, 'KLAPPE_DIR_NOT_FOUND') WHERE NEW.error = 'DIR_NOT_FOUND';
  SELECT RAISE(ABORT, 'KLAPPE_DIR_BUSY') WHERE NEW.error = 'DIR_BUSY';
  SELECT RAISE(ABORT, 'KLAPPE_NAME_TAKEN') WHERE NEW.error = 'NAME_TAKEN';
  SELECT RAISE(ABORT, 'KLAPPE_PATH_TOO_LONG') WHERE NEW.error = 'PATH_TOO_LONG';
END;
