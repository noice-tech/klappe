/**
 * Password hashing on native scrypt, in Better Auth's format and with its parameters. Its own fallback
 * on Workers is pure JavaScript and takes seconds of CPU time (better-auth#8860).
 */
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const KEY_BYTES = 64
const COST = { N: 16_384, r: 16, p: 1, maxmem: 128 * 16_384 * 16 * 2 }

const deriveKey = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, COST, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  })

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')

  return `${salt}:${(await deriveKey(password, salt)).toString('hex')}`
}

export async function verifyPassword(input: {
  hash: string
  password: string
}): Promise<boolean> {
  const [salt = '', key = ''] = input.hash.split(':')
  const expected = Buffer.from(key, 'hex')

  return (
    expected.length === KEY_BYTES &&
    timingSafeEqual(await deriveKey(input.password, salt), expected)
  )
}

/** Recognizes an OWNER_PASSWORD later. Keyed, so the database alone does not help to guess the password. */
export const ownerPasswordMark = (password: string, secret: string) =>
  createHmac('sha256', secret)
    .update(`owner-password:${password}`)
    .digest('hex')
