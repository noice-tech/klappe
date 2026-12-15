/**
 * Random identifiers. Uses crypto.getRandomValues (available in Workers and browsers).
 *
 * Link code: 12 chars from a 32-symbol alphabet (5 bits each → 60 bits). The alphabet is lowercase
 * a–z and 2–9 without the look-alikes l, o, 0, 1. 256 is a multiple of 32, so `byte & 31` is unbiased.
 */
export const CODE_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'
export const CODE_LENGTH = 12
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`)

function randomString(length: number): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let out = ''

  for (const b of bytes) {
    out += CODE_ALPHABET[b & 31]
  }

  return out
}

/** New share-link code (the only credential of a folder link). */
export function newCode(): string {
  return randomString(CODE_LENGTH)
}

export function isValidCode(s: string): boolean {
  return CODE_RE.test(s)
}

/** Opaque row id (folders, files, uploads): 20 chars = 100 bits. */
export function newId(): string {
  return randomString(20)
}

export function isValidId(s: string): boolean {
  return /^[abcdefghijkmnpqrstuvwxyz23456789]{20}$/.test(s)
}
