/**
 * CRC-32 of a concatenation from the CRC-32s of its pieces (zlib's crc32_combine): parts are hashed
 * independently and in parallel, and resumed parts are never read again.
 */
const POLY = 0xedb88320

/** a(x)·b(x) mod p(x), reflected. */
function multModP(a: number, b: number): number {
  let m = 0x80000000
  let p = 0

  for (;;) {
    if (a & m) {
      p ^= b

      if ((a & (m - 1)) === 0) {
        return p >>> 0
      }
    }

    m >>>= 1
    b = b & 1 ? (b >>> 1) ^ POLY : b >>> 1
  }
}

/** X2N[k] = x^(2^k) mod p(x). */
const X2N: number[] = [0x40000000]

for (let k = 1; k < 32; k++) {
  X2N.push(multModP(X2N[k - 1]!, X2N[k - 1]!))
}

/** x^(n·2^k) mod p(x). */
function x2nModP(n: number, k: number): number {
  let p = 0x80000000

  for (; n > 0; n = Math.floor(n / 2), k++) {
    if (n % 2) {
      p = multModP(X2N[k & 31]!, p)
    }
  }

  return p
}

/** CRC-32 of A + B from crc(A), crc(B) and B's length in bytes. */
export function crc32Combine(
  crcA: number,
  crcB: number,
  lengthB: number
): number {
  return (multModP(x2nModP(lengthB, 3), crcA) ^ crcB) >>> 0
}
