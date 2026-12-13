/** Row shapes of D1 tables (snake_case, exactly as stored). See migrations/0001_init.sql. */

export interface SettingsRow {
  id: 1;
  studio_name: string;
  accent_color: string;
  logo_r2_key: string | null;
  logo_content_type: string | null;
  default_expiry_days: number | null;
  default_quota_bytes: number;
  instance_cap_bytes: number;
  zip_timezone: string;
  session_epoch: number;
  updated_at: number;
}

export interface FolderRow {
  id: string;
  code: string;
  name: string;
  slug: string;
  show_slug: 0 | 1;
  expires_at: number | null;
  quota_bytes: number;
  used_bytes: number;
  reserved_bytes: number;
  file_count: number;
  created_at: number;
  last_activity_at: number;
}

export interface FileRow {
  id: string;
  folder_id: string;
  path: string;
  path_fold: string;
  size: number;
  sha256: string;
  crc32: number;
  last_modified: number;
  part_size: number;
  first_part_sha256: string;
  last_part_sha256: string;
  r2_key: string;
  uploaded_by_owner: 0 | 1;
  renamed_from: string | null;
  created_at: number;
}

export interface UploadRow {
  id: string;
  folder_id: string;
  path: string;
  path_fold: string;
  client_path: string;
  size: number;
  last_modified: number;
  part_size: number;
  part_count: number;
  first_part_sha256: string;
  last_part_sha256: string;
  sha256: string | null;
  crc32: number | null;
  r2_key: string;
  r2_upload_id: string | null;
  by_owner: 0 | 1;
  status: "active" | "completed";
  done_parts: number;
  done_bytes: number;
  created_at: number;
  updated_at: number;
}

export interface UploadPartRow {
  upload_id: string;
  part_number: number;
  state: "pending" | "done";
  claim: string | null;
  claim_client: string | null;
  claimed_at: number | null;
  sha256: string;
  size: number;
  etag: string | null;
  completed_at: number | null;
}

export interface R2DeletionRow {
  id: number;
  r2_key: string;
  r2_upload_id: string | null;
  attempts: number;
  created_at: number;
}

export interface FolderPurgeRow {
  folder_id: string;
  attempts: number;
  created_at: number;
}

/** R2 key layout. Keys never contain user-supplied paths. */
export const r2Keys = {
  file: (folderId: string, uploadId: string) => `f/${folderId}/${uploadId}`,
  /** Prefix of every object of a folder (folder_purges). */
  folderPrefix: (folderId: string) => `f/${folderId}/`,
  logo: (id: string) => `branding/logo-${id}`,
} as const;

/** A resolved, non-expired share (produced by the API layer, consumed by zip/files handlers). */
export interface ShareContext {
  code: string;
  folder: FolderRow;
  /** Valid owner session on this request. */
  isOwner: boolean;
}
