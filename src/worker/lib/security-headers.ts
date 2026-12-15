/**
 * Security headers.
 */

/** Every non-shell response (API JSON, file/ZIP bytes, logo): stored content can never run script. */
export const SANDBOX_CSP = "default-src 'none'; sandbox; frame-ancestors 'none'"

/** The HTML shell in production builds. Dev mode gets no CSP (Vite HMR needs inline scripts). */
export const SHELL_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

export type ResponseKind = 'api' | 'shell' | 'asset'

/**
 * Returns a response carrying the security headers. Responses from fetch()/ASSETS have immutable
 * headers, so they are re-wrapped (the body stream is passed through, not copied).
 */
export function withSecurityHeaders(
  res: Response,
  kind: ResponseKind,
  dev: boolean
): Response {
  let out = res

  try {
    out.headers.set('x-content-type-options', 'nosniff')
  } catch {
    out = new Response(res.body, res)
    out.headers.set('x-content-type-options', 'nosniff')
  }

  const h = out.headers
  h.set('referrer-policy', 'no-referrer')
  h.set('x-frame-options', 'DENY')

  if (kind === 'api') {
    h.set('content-security-policy', SANDBOX_CSP)
  } else if (kind === 'shell') {
    if (dev) {
      h.delete('content-security-policy')
    } else {
      h.set('content-security-policy', SHELL_CSP)
    }
  }

  return out
}
