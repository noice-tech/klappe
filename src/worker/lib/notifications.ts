/**
 * Emails about new files: one per recipient for everything one person uploads into a folder in one go.
 *
 * Finishing an upload puts the file into that person's open batch, in the same D1 transaction, so nothing
 * gets lost and there is no extra round trip. A cron (every 2 minutes) sends a batch once no file arrived for
 * NOTIFY_QUIET_MS and no upload of that person is still running. Everything that decides about an email is
 * read when it is sent: access, settings, expiry, and the files with their current names.
 *
 * A cron and not a Durable Object alarm: an alarm would be more punctual and would not need the batch rows in
 * D1, but the call to it can fail after the upload is stored, and adding a Durable Object class stops
 * Cloudflare from rolling back to an earlier version, which docs/UPDATE.md relies on. A batch costs about
 * 6 written rows plus one per email, however many files it has.
 */
import { newId } from '../../shared/ids'
import {
  NOTIFY_QUIET_MS,
  NOTIFY_STALLED_MS,
  UNSUBSCRIBE_API_PATH,
  UNSUBSCRIBE_PATH
} from '../../shared/constants'
import { isTeamRole, type Role } from '../../shared/roles'
import { sharePath } from '../../shared/slug'
import {
  getDb,
  loadSettings,
  type FileRow,
  type Settings,
  type Upload
} from '../db'
import type { Env } from '../env'
import { auth, toSessionUser } from './auth'
import { newFilesEmail, sendEmail, type EmailLocale } from './email'
import { errorMessage } from './errors'
import { featureActive } from './features'
import { unsubscribeToken } from './unsubscribe'
import { toUploaderDto } from './uploader'

/** As in wrangler.jsonc. The other cron is the hourly cleanup. */
export const NOTIFICATIONS_CRON = '*/2 * * * *'

/** The open batch is touched at most this often, to write fewer rows. */
const TOUCH_MS = 30_000

/** D1 allows 50 queries per run on Free: 2, 3 per batch and 1 per email. */
const MAX_BATCHES = 5
const MAX_EMAILS = 20

const MAX_LISTED = 20

/** 5 minutes, then twice as long each time: the last try is about 21 hours after the first. */
const RETRY_MS = 5 * 60_000
const MAX_ATTEMPTS = 9

/** Cloudflare will refuse this recipient every time. */
const REFUSED_FOR_GOOD = new Set([
  'E_RECIPIENT_NOT_ALLOWED',
  'E_RECIPIENT_PLAN_RESTRICTED',
  'E_RECIPIENT_SUPPRESSED',
  'E_VALIDATION_ERROR'
])

/** The unsubscribe link needs the secret too. */
export const notificationsActive = (env: Env, settings: Settings) =>
  auth !== null && featureActive(env, settings, 'notifications')

/** Uploads started before browsers had an id have neither. */
const uploaderKey = (u: Upload) => u.uploadedByUserId ?? u.uploader ?? ''

/** Opens or touches the batch of an upload that was just marked as completed. Goes before its row is deleted. */
export const batchUpload = (
  d1: D1Database,
  u: Upload,
  origin: string,
  now: number
) =>
  d1
    .prepare(
      `INSERT INTO notification_batches (id, folder_id, uploader, origin, last_file_at)
       SELECT ?, folder_id, ?, ?, ? FROM uploads WHERE id = ? AND status = 'completed'
       ON CONFLICT (folder_id, uploader) WHERE retry_at IS NULL
       DO UPDATE SET last_file_at = excluded.last_file_at
       WHERE last_file_at < excluded.last_file_at - ${TOUCH_MS}`
    )
    .bind(newId(), uploaderKey(u), origin, now, u.id)

/** The batch a new file belongs to. Without `batchUpload` in the same transaction: none. */
export const openBatchId = {
  sql: `(SELECT id FROM notification_batches WHERE folder_id = ? AND uploader = ? AND retry_at IS NULL)`,
  params: (u: Upload, active: boolean) => [
    u.folderId,
    active ? uploaderKey(u) : null
  ]
}

interface Batch {
  id: string
  folderId: string
  uploader: string
  origin: string
  lastFileAt: number
  retryAt: number | null
  attempts: number
  doneUserIds: string
}

interface BatchFile {
  path: string
  uploadedByUserId: string | null
  uploadedAs: FileRow['uploadedAs']
  uploader: string | null
  uploaderName: string | null
  name: string | null
  role: Role | null
  /** Of the whole batch. */
  count: number
  bytes: number
}

interface Recipient {
  id: string
  name: string
  email: string
  role: Role
  locale: EmailLocale | null
}

interface BatchFolder {
  name: string
  slug: string
  showSlug: number
  code: string
}

async function loadBatch(d1: D1Database, batch: Batch, now: number) {
  const [folder, files, recipients] = await d1.batch([
    d1
      .prepare(
        `SELECT name, slug, show_slug AS showSlug, code FROM folders
         WHERE id = ? AND (expires_at IS NULL OR expires_at > ?)`
      )
      .bind(batch.folderId, now),
    d1
      .prepare(
        `SELECT f.path, f.uploaded_by_user_id AS uploadedByUserId, f.uploaded_as AS uploadedAs,
                f.uploader, f.uploader_name AS uploaderName,
                u.name, u.role, COUNT(*) OVER () AS count, SUM(f.size) OVER () AS bytes
         FROM files f LEFT JOIN user u ON u.id = f.uploaded_by_user_id
         WHERE f.folder_id = ? AND f.notification_batch_id = ?
         ORDER BY f.path LIMIT ${MAX_LISTED}`
      )
      .bind(batch.folderId, batch.id),
    d1
      .prepare(
        `SELECT u.id, u.name, u.email, u.role, u.locale
         FROM user u
         LEFT JOIN folder_access a ON a.user_id = u.id AND a.folder_id = ?1
         LEFT JOIN notification_prefs here ON here.user_id = u.id AND here.folder_id = ?1
         LEFT JOIN notification_prefs everywhere ON everywhere.user_id = u.id AND everywhere.folder_id IS NULL
         WHERE u.id <> ?2 AND u.banned = 0
           AND (u.role IN ('owner', 'member') OR a.user_id IS NOT NULL)
           AND COALESCE(here.enabled, everywhere.enabled, u.role <> 'member')
         ORDER BY u.id`
      )
      .bind(batch.folderId, batch.uploader)
  ])

  return {
    folder: folder!.results[0] as BatchFolder | undefined,
    files: files!.results as unknown as BatchFile[],
    recipients: recipients!.results as unknown as Recipient[]
  }
}

function compose(
  to: Recipient,
  batch: Batch,
  folder: BatchFolder,
  files: BatchFile[],
  settings: Settings,
  secret: string
) {
  const first = files[0]!

  const token = unsubscribeToken(secret, {
    userId: to.id,
    folderId: batch.folderId
  })

  const kind = isTeamRole(to.role) ? 'team' : 'guest'

  return newFilesEmail(to.locale ?? 'en', {
    by: toUploaderDto(
      first,
      first.role && { name: first.name!, role: first.role },
      { viewer: { kind, canUpload: true }, user: null, settings },
      null
    ),
    toTeam: kind === 'team',
    folder: folder.name,
    count: first.count,
    bytes: first.bytes,
    paths: files.map((f) => f.path),
    url:
      batch.origin + sharePath(folder.slug, folder.showSlug === 1, folder.code),
    unsubscribeUrl: `${batch.origin}${UNSUBSCRIBE_PATH}#${new URLSearchParams({ token })}`,
    oneClickUrl: `${batch.origin}${UNSUBSCRIBE_API_PATH}?${new URLSearchParams({ token })}`
  })
}

/**
 * Sends one batch, at most `limit` emails. It is claimed first by moving `retry_at`, so a run at the same
 * time leaves it alone and a run that dies is repeated later. Everybody who got the email is noted at once:
 * a repeat skips them. Only a crash between sending and noting can send one email twice.
 */
async function sendBatch(
  env: Env,
  batch: Batch,
  settings: Settings,
  now: number,
  limit: number
): Promise<{ sent: number; failed: number }> {
  const d1 = env.DB
  const attempts = batch.attempts + 1

  const claimed = await d1
    .prepare(
      `UPDATE notification_batches SET retry_at = ?, attempts = ?
       WHERE id = ? AND retry_at IS ? AND last_file_at = ? RETURNING id`
    )
    .bind(
      now + RETRY_MS * 2 ** batch.attempts,
      attempts,
      batch.id,
      batch.retryAt,
      batch.lastFileAt
    )
    .all()

  if (claimed.results.length === 0) {
    return { sent: 0, failed: 0 }
  }

  const { folder, files, recipients } = await loadBatch(d1, batch, now)
  const done = new Set(JSON.parse(batch.doneUserIds) as string[])
  const byLink = !files[0]?.uploadedAs

  const open =
    folder && files.length > 0
      ? recipients.filter(
          (r) =>
            !done.has(r.id) &&
            toSessionUser(r).email !== null &&
            (isTeamRole(r.role) || !byLink)
        )
      : []

  const chosen = open.slice(0, limit)
  let sent = 0
  let failed = 0

  for (const to of chosen) {
    try {
      await sendEmail(
        env,
        to.email,
        settings.displayName,
        compose(to, batch, folder!, files, settings, env.BETTER_AUTH_SECRET!)
      )
      sent++
    } catch (e) {
      console.error('notification email failed', errorMessage(e))
      failed++

      if (!REFUSED_FOR_GOOD.has((e as { code?: string }).code ?? '')) {
        continue
      }
    }

    done.add(to.id)
    await d1
      .prepare('UPDATE notification_batches SET done_user_ids = ? WHERE id = ?')
      .bind(JSON.stringify([...done]), batch.id)
      .run()
  }

  if (open.every((r) => done.has(r.id)) || attempts >= MAX_ATTEMPTS) {
    await d1
      .prepare('DELETE FROM notification_batches WHERE id = ?')
      .bind(batch.id)
      .run()
  } else if (chosen.every((r) => done.has(r.id))) {
    await d1
      .prepare(
        'UPDATE notification_batches SET retry_at = ?, attempts = ? WHERE id = ?'
      )
      .bind(now, batch.attempts, batch.id)
      .run()
  }

  return { sent, failed }
}

/** One cron run. What does not fit waits for the next one. */
export async function sendNotifications(env: Env, now: number) {
  const { results: due } = await env.DB.prepare(
    `SELECT id, folder_id AS folderId, uploader, origin, last_file_at AS lastFileAt, retry_at AS retryAt,
            attempts, done_user_ids AS doneUserIds
     FROM notification_batches b
     WHERE CASE WHEN retry_at IS NULL
       THEN last_file_at <= ? AND NOT EXISTS (
         SELECT 1 FROM uploads u WHERE u.folder_id = b.folder_id AND u.updated_at > ?
           AND COALESCE(u.uploaded_by_user_id, u.uploader, '') = b.uploader)
       ELSE retry_at <= ? END
     ORDER BY last_file_at LIMIT ${MAX_BATCHES}`
  )
    .bind(now - NOTIFY_QUIET_MS, now - NOTIFY_STALLED_MS, now)
    .all<Batch>()

  const report = { batches: due.length, sent: 0, failed: 0 }

  if (due.length === 0) {
    return report
  }

  const settings = await loadSettings(getDb(env.DB))

  if (!notificationsActive(env, settings)) {
    await env.DB.prepare('DELETE FROM notification_batches').run()

    return report
  }

  for (const batch of due) {
    const limit = MAX_EMAILS - report.sent - report.failed

    if (limit <= 0) {
      break
    }

    try {
      const { sent, failed } = await sendBatch(env, batch, settings, now, limit)
      report.sent += sent
      report.failed += failed
    } catch (e) {
      console.error('notification batch failed', errorMessage(e))
    }
  }

  return report
}
