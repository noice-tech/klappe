/**
 * Upload engine entry. The UI imports the upload module only through this file.
 */
import { api } from '../lib/api-client'
import { createIndexedDbCache } from './cache'
import { createEngine } from './engine'
import { createHashClient } from './hash-client'
import type { Connectivity } from './ports'
import type { UploadEngine, UploadEngineOptions } from './types'
import { putPartXhr } from './xhr'

export type * from './types'

export { collectFromDataTransfer, collectFromFileList } from './collect'

export { isUserRetryable, nextStepFor, type NextStep } from './retryable'

function browserConnectivity(): Connectivity {
  return {
    isOnline: () =>
      typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    subscribe(listener) {
      if (typeof window === 'undefined') {
        return () => undefined
      }

      const on = () => listener(true)
      const off = () => listener(false)
      window.addEventListener('online', on)
      window.addEventListener('offline', off)

      return () => {
        window.removeEventListener('online', on)
        window.removeEventListener('offline', off)
      }
    }
  }
}

/**
 * One engine per SharePage mount. It creates its hash Worker lazily (first file) and terminates it
 * on dispose(). Unfinished sessions are left on the server on dispose so they can be resumed.
 */
export function createUploadEngine(opts: UploadEngineOptions): UploadEngine {
  return createEngine(opts, {
    api,
    putPart: putPartXhr,
    hasher: createHashClient(),
    cache: createIndexedDbCache(),
    connectivity: browserConnectivity()
  })
}
