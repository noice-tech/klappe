/**
 * Typed client for the Klappe API (Hono RPC: request and response types come from the Worker's
 * routes). Throws ApiClientError for HTTP errors (with the server's code) and network failures (NETWORK).
 */
import { hc, type ClientResponse } from 'hono/client'
import type { AnyErrorCode, ApiErrorBody } from '../../shared/api'
import type {
  AddCommentRequest,
  CreateFolderRequest,
  InitUploadRequest,
  InviteRequest,
  SettingsUpdateRequest,
  TeamInviteRequest,
  UpdateFolderRequest,
  UploadProgressRequest
} from '../../shared/schemas'
import type { Role } from '../../shared/roles'
import type { ApiType } from '../../worker'

export class ApiClientError extends Error {
  constructor(
    /** 0 for network errors */
    readonly status: number,
    readonly code: AnyErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'ApiClientError'
  }
}

export async function toApiClientError(res: Response): Promise<ApiClientError> {
  const answer = (await res.json().catch(() => null)) as
    | ApiErrorBody
    | ApiErrorBody['error']
    | null

  // EXTERNAL: Better Auth answers { code, message } without our `error` wrapper.
  const error = answer && 'error' in answer ? answer.error : answer
  const retryAfter = Number(res.headers.get('retry-after'))

  return new ApiClientError(
    res.status,
    error?.code ?? (res.status >= 500 ? 'INTERNAL' : 'UNKNOWN'),
    error?.message ?? res.statusText,
    error?.details,
    retryAfter > 0 ? retryAfter : undefined
  )
}

const client = hc<ApiType>('/api')

type AnyResponse = ClientResponse<any, any, any>

/** Rejects with an ApiClientError when there is no answer or an HTTP error. */
export async function answered<R extends AnyResponse | Response>(
  request: Promise<R>
): Promise<R> {
  let res: R

  try {
    res = await request
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      throw e
    }

    throw new ApiClientError(
      0,
      'NETWORK',
      (e as Error)?.message ?? 'network error'
    )
  }

  if (!res.ok) {
    throw await toApiClientError(res as unknown as Response)
  }

  return res
}

async function call<R extends AnyResponse>(
  request: Promise<R>
): Promise<Awaited<ReturnType<R['json']>>> {
  const res = await answered(request)

  return res.status === 204 ? (undefined as never) : res.json()
}

const share = (code: string) => ({ param: { code } })
const folder = (folderId: string) => ({ param: { folderId } })
const person = (userId: string) => ({ param: { userId } })

export const api = {
  branding: (signal?: AbortSignal) =>
    call(client.branding.$get(undefined, { init: { signal } })),
  session: (locale: 'en' | 'de', signal?: AbortSignal) =>
    call(client.session.$get({ query: { locale } }, { init: { signal } })),
  signInMethods: (signal?: AbortSignal) =>
    call(client['sign-in-methods'].$get(undefined, { init: { signal } })),

  settings: (signal?: AbortSignal) =>
    call(client.admin.settings.$get(undefined, { init: { signal } })),
  folderDefaults: (signal?: AbortSignal) =>
    call(client.admin['folder-defaults'].$get(undefined, { init: { signal } })),
  storageCost: (signal?: AbortSignal) =>
    call(client.admin['storage-cost'].$get(undefined, { init: { signal } })),
  updateSettings: (json: SettingsUpdateRequest) =>
    call(client.admin.settings.$put({ json })),
  uploadLogo: (file: Blob) =>
    call(
      client.admin.settings.logo.$put(undefined, {
        init: { body: file, headers: { 'content-type': file.type } }
      })
    ),
  deleteLogo: () => call(client.admin.settings.logo.$delete()),

  folders: (signal?: AbortSignal) =>
    call(client.admin.folders.$get(undefined, { init: { signal } })),
  createFolder: (json: CreateFolderRequest) =>
    call(client.admin.folders.$post({ json })),
  updateFolder: (id: string, json: UpdateFolderRequest) =>
    call(client.admin.folders[':folderId'].$patch({ ...folder(id), json })),
  deleteFolder: (id: string) =>
    call(client.admin.folders[':folderId'].$delete(folder(id))),
  regenerateCode: (id: string) =>
    call(
      client.admin.folders[':folderId']['regenerate-code'].$post(folder(id))
    ),

  people: (id: string, signal?: AbortSignal) =>
    call(
      client.admin.folders[':folderId'].access.$get(folder(id), {
        init: { signal }
      })
    ),
  invite: (id: string, json: InviteRequest) =>
    call(
      client.admin.folders[':folderId'].access.$post({ ...folder(id), json })
    ),
  resendInvite: (folderId: string, userId: string, locale: 'en' | 'de') =>
    call(
      client.admin.folders[':folderId'].access[':userId'].invite.$post({
        param: { folderId, userId },
        json: { locale }
      })
    ),
  removePerson: (folderId: string, userId: string) =>
    call(
      client.admin.folders[':folderId'].access[':userId'].$delete({
        param: { folderId, userId }
      })
    ),

  team: (signal?: AbortSignal) =>
    call(client.admin.team.$get(undefined, { init: { signal } })),
  inviteToTeam: (json: TeamInviteRequest) =>
    call(client.admin.team.$post({ json })),
  resendTeamInvite: (userId: string, locale: 'en' | 'de') =>
    call(
      client.admin.team[':userId'].invite.$post({
        ...person(userId),
        json: { locale }
      })
    ),
  withdrawTeamInvite: (userId: string) =>
    call(client.admin.team[':userId'].invite.$delete(person(userId))),
  changeRole: (userId: string, role: Role) =>
    call(
      client.admin.team[':userId'].$patch({ ...person(userId), json: { role } })
    ),
  removeAccount: (userId: string) =>
    call(client.admin.team[':userId'].$delete(person(userId))),

  sharedFolders: (signal?: AbortSignal) =>
    call(client['shared-folders'].$get(undefined, { init: { signal } })),

  notifications: (signal?: AbortSignal) =>
    call(client.notifications.$get(undefined, { init: { signal } })),
  setNotifications: (enabled: boolean) =>
    call(client.notifications.$put({ json: { enabled } })),
  folderNotifications: (code: string, signal?: AbortSignal) =>
    call(
      client.s[':code'].notifications.$get(share(code), { init: { signal } })
    ),
  setFolderNotifications: (code: string, enabled: boolean | null) =>
    call(
      client.s[':code'].notifications.$put({
        ...share(code),
        json: { enabled }
      })
    ),
  unsubscribe: (token: string) =>
    call(client.unsubscribe.$post({ query: { token } })),

  share: (code: string, signal?: AbortSignal) =>
    call(client.s[':code'].$get(share(code), { init: { signal } })),
  uploadProgress: (
    code: string,
    json: UploadProgressRequest,
    signal?: AbortSignal
  ) =>
    call(
      client.s[':code'].progress.$post(
        { param: { code }, json },
        { init: { signal } }
      )
    ),
  /** `dir`: the folder they are deleted with. */
  deleteFiles: (code: string, ids: string[], dir?: string) =>
    call(
      client.s[':code'].files.delete.$post({
        param: { code },
        json: { ids, dir }
      })
    ),
  moveFiles: (code: string, ids: string[], to: string) =>
    call(
      client.s[':code'].files.move.$post({ param: { code }, json: { ids, to } })
    ),
  createDir: (code: string, path: string) =>
    call(client.s[':code'].dirs.$post({ param: { code }, json: { path } })),
  moveDir: (code: string, from: string, to: string) =>
    call(
      client.s[':code'].dirs.move.$post({
        param: { code },
        json: { from, to }
      })
    ),
  deleteDir: (code: string, path: string, ids: string[]) =>
    call(
      client.s[':code'].dirs.delete.$post({
        param: { code },
        json: { path, ids }
      })
    ),
  comments: (code: string, fileId: string, signal?: AbortSignal) =>
    call(
      client.s[':code'].files[':fileId'].comments.$get(
        { param: { code, fileId } },
        { init: { signal } }
      )
    ),
  addComment: (code: string, fileId: string, json: AddCommentRequest) =>
    call(
      client.s[':code'].files[':fileId'].comments.$post({
        param: { code, fileId },
        json
      })
    ),
  editComment: (
    code: string,
    fileId: string,
    commentId: string,
    body: string
  ) =>
    call(
      client.s[':code'].files[':fileId'].comments[':commentId'].$patch({
        param: { code, fileId, commentId },
        json: { body }
      })
    ),
  deleteComment: (code: string, fileId: string, commentId: string) =>
    call(
      client.s[':code'].files[':fileId'].comments[':commentId'].$delete({
        param: { code, fileId, commentId }
      })
    ),

  initUpload: (code: string, json: InitUploadRequest) =>
    call(client.s[':code'].uploads.$post({ param: { code }, json })),
  completeUpload: (code: string, uploadId: string, crc32: number) =>
    call(
      client.s[':code'].uploads[':uploadId'].complete.$post({
        param: { code, uploadId },
        json: { crc32 }
      })
    ),
  abortUpload: (code: string, uploadId: string) =>
    call(
      client.s[':code'].uploads[':uploadId'].$delete({
        param: { code, uploadId }
      })
    ),
  zipManifest: (code: string, prefix: string) =>
    call(client.s[':code'].zip.$get({ param: { code }, query: { prefix } })),

  partUrl: (code: string, uploadId: string, n: number) =>
    `/api/s/${encodeURIComponent(code)}/uploads/${encodeURIComponent(uploadId)}/parts/${n}`
}
