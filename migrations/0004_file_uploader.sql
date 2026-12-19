-- People with the link can delete the files they uploaded. `uploader` is the SHA-256 of the random id in
-- the uploading browser's cookie; NULL for the owner's files and for files from before this migration.
ALTER TABLE uploads ADD COLUMN uploader TEXT;
ALTER TABLE files ADD COLUMN uploader TEXT;
