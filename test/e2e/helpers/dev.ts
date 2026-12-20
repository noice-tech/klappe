/**
 * What the local dev server keeps: emails "sent" through the simulated EMAIL binding, and its D1
 * database. Both come from the Local Explorer API of Cloudflare's Vite plugin.
 */
import { pollUntil } from './util'

const EXPLORER = '/cdn-cgi/local/explorer/api'

interface SentEmail {
  messageId: string
  to: string[]
  subject: string
  sentAt: string
}

async function explorer<T>(
  base: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(new URL(EXPLORER + path, base), init)

  if (!res.ok) {
    throw new Error(`local explorer ${path}: HTTP ${res.status}`)
  }

  return ((await res.json()) as { result: T }).result
}

/** The newest emails, newest first. */
export const sentEmails = (base: string) =>
  explorer<SentEmail[]>(base, '/local/email/sending')

/** Runs `request` and returns the one new email to `to`, with its text and the link in it. */
export async function emailAfter(
  base: string,
  to: string,
  request: () => Promise<void>
): Promise<{ subject: string; text: string; link: string }> {
  const before = new Set((await sentEmails(base)).map((m) => m.messageId))
  await request()

  const { messageId, subject } = await pollUntil(
    async () =>
      (await sentEmails(base)).find(
        (m) => !before.has(m.messageId) && m.to.includes(to)
      ),
    { timeout: 15_000, interval: 200, message: `an email to ${to}` }
  )

  const { text } = await explorer<{ text: string }>(
    base,
    `/local/email/sending?email_id=${encodeURIComponent(messageId)}`
  )

  return { subject, text, link: /https?:\S+/.exec(text)![0] }
}

/** For state no endpoint can bring back, such as an owner who never set a password. */
export async function runSql(base: string, sql: string): Promise<void> {
  const [db] = await explorer<{ uuid: string }[]>(base, '/d1/database')
  await explorer(base, `/d1/database/${db!.uuid}/raw`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sql })
  })
}

/** Runs the cron for emails about new files as if it were `minutes` later, so no test waits for the quiet period. */
export async function sendNotifications(
  base: string,
  minutes = 6
): Promise<void> {
  const query = new URLSearchParams({
    cron: '*/2 * * * *',
    time: String(Date.now() + minutes * 60_000)
  })

  const res = await fetch(new URL(`/cdn-cgi/local/scheduled?${query}`, base))

  if (!res.ok) {
    throw new Error(`cron: HTTP ${res.status}`)
  }
}
