/**
 * The token that switches off one person's emails about one folder without signing in. It is signed with a
 * key of its own, derived from BETTER_AUTH_SECRET, so it can do nothing else. It does not expire: people
 * unsubscribe from old emails too.
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'

export interface UnsubscribeTarget {
  userId: string
  folderId: string
}

function sign(secret: string, value: string): Buffer {
  const key = hkdfSync('sha256', secret, '', 'klappe/unsubscribe', 32)

  return createHmac('sha256', new Uint8Array(key)).update(value).digest()
}

/** Ids never contain a dot. */
export function unsubscribeToken(
  secret: string,
  { userId, folderId }: UnsubscribeTarget
): string {
  const value = `${userId}.${folderId}`

  return `${value}.${sign(secret, value).toString('base64url')}`
}

export function readUnsubscribeToken(
  secret: string,
  token: string
): UnsubscribeTarget | null {
  const [userId, folderId, signature, ...rest] = token.split('.')

  if (!userId || !folderId || !signature || rest.length > 0) {
    return null
  }

  const given = Buffer.from(signature, 'base64url')
  const expected = sign(secret, `${userId}.${folderId}`)

  return given.length === expected.length && timingSafeEqual(given, expected)
    ? { userId, folderId }
    : null
}
