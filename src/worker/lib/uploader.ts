/**
 * Who uploaded a file, without accounts: a random id in an HttpOnly cookie identifies the browser.
 * D1 stores only its SHA-256, and a file can be deleted through the link by the browser that started it.
 */
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { UPLOADER_COOKIE, UPLOADER_TTL_MS } from '../../shared/constants'
import { isValidId, newId } from '../../shared/ids'
import type { AppEnv } from '../env'

async function hash(id: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(id)
  )

  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Stored form of this browser's uploader id, or null when it has none. */
export async function currentUploader<E extends AppEnv>(
  c: Context<E>
): Promise<string | null> {
  const id = getCookie(c, UPLOADER_COOKIE)

  return id && isValidId(id) ? hash(id) : null
}

/**
 * Like currentUploader, but issues the cookie when missing and renews it. The folder view calls this
 * too, so the parallel first uploads of a page already share one id.
 */
export async function ensureUploader<E extends AppEnv>(
  c: Context<E>
): Promise<string> {
  const sent = getCookie(c, UPLOADER_COOKIE)
  const id = sent && isValidId(sent) ? sent : newId()
  setCookie(c, UPLOADER_COOKIE, id, {
    httpOnly: true,
    sameSite: 'Strict',
    path: '/api/s',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: UPLOADER_TTL_MS / 1000
  })

  return hash(id)
}
