import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { z } from 'zod'
import type { ErrorCode } from '../../shared/api'
import { ApiError } from './errors'

/**
 * Zod validation for a request part. A failure is 400 BAD_REQUEST with details.field, or the error
 * code an issue names in `params.code` (e.g. INVALID_PATH) with the other params as details.
 */
export const valid = <S extends z.ZodType, T extends keyof ValidationTargets>(
  target: T,
  schema: S
) =>
  zValidator(target, schema, (result) => {
    if (result.success) {
      return
    }

    const issue = result.error.issues[0]!
    const field = issue.path.join('.')

    const { code, ...details } = ('params' in issue ? issue.params : {}) as {
      code?: ErrorCode
    }

    if (code) {
      throw new ApiError(400, code, `${field}: ${code}`, details)
    }

    throw new ApiError(400, 'BAD_REQUEST', `Invalid field: ${field}`, {
      field
    })
  })
