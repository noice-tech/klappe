-- Uploads move to Uppy: each part carries its MD5 (checked against R2's ETag) and CRC-32 (combined
-- by the browser into the file's CRC-32 for ZIPs). Sessions resume by (client path, size, mtime).
-- SHA-256 fingerprints, part claims and the D1 rate-limit table (now a Workers rate-limit binding)
-- are gone.

-- Unfinished uploads from before this migration cannot resume (their parts have no CRC-32). The
-- uploads_release trigger queues their multipart aborts for the cron.
DELETE FROM uploads;

ALTER TABLE files DROP COLUMN sha256;
ALTER TABLE files DROP COLUMN part_size;
ALTER TABLE files DROP COLUMN first_part_sha256;
ALTER TABLE files DROP COLUMN last_part_sha256;

ALTER TABLE uploads DROP COLUMN first_part_sha256;
ALTER TABLE uploads DROP COLUMN last_part_sha256;
ALTER TABLE uploads DROP COLUMN sha256;
ALTER TABLE uploads DROP COLUMN crc32;

ALTER TABLE upload_parts DROP COLUMN claim;
ALTER TABLE upload_parts DROP COLUMN claim_client;
ALTER TABLE upload_parts DROP COLUMN claimed_at;
ALTER TABLE upload_parts DROP COLUMN sha256;
ALTER TABLE upload_parts ADD COLUMN crc32 INTEGER NOT NULL DEFAULT 0;

DROP TABLE rate_limits;
