/**
 * Cross-transfer access: a link holder is scoped to exactly one folder. With
 * folder A's link nobody can read, upload into, complete, cancel or even detect folder B's files or
 * upload sessions; guests have no owner rights; guests cannot delete completed files.
 */
import { readFile } from 'node:fs/promises'
import { SHA256_EMPTY } from '../../src/shared/constants'
import { errorCodeOf } from './helpers/api'
import { KlappeApi } from './helpers/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { readZip } from './helpers/zip'
import { CODE_ALPHABET, CODE_LENGTH } from '../../src/shared/ids'
import { sha256Hex } from './helpers/hash'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import { expectFileTree, openShare } from './helpers/ui'

test.describe('cross-transfer access', () => {
  test("folder A's link cannot touch folder B's files or uploads", async ({
    owner,
    guestApi,
    fx,
    guestPage,
    base
  }, testInfo) => {
    const log: { route: string; status: number; code?: string }[] = []

    const note = (route: string, status: number, body?: unknown) =>
      log.push({ route, status, code: errorCodeOf(body) })

    test.setTimeout(180_000)

    const a = await owner.createFolder({
      name: uniqueName('E2E folder A'),
      expiry: { kind: 'days', days: 7 }
    })

    const b = await owner.createFolder({
      name: uniqueName('E2E folder B'),
      expiry: { kind: 'days', days: 7 }
    })

    const fileA = await seedFile(guestApi, a.code, fx, fx.one('dup1'), 'a.mov')

    const fileB = await seedFile(
      guestApi,
      b.code,
      fx,
      fx.one('dup2'),
      'secret.mov'
    )

    const big = fx.one('resume')
    const bytes = new Uint8Array(await readFile(fx.abs(big)))

    const partial = await guestApi.uploadBytesPartially(
      b.code,
      big.uploadPath,
      bytes,
      big.mtimeMs,
      1
    )

    if (partial.kind !== 'partial') {
      throw new Error('expected an unfinished upload in B')
    }

    const uploadB = partial.upload

    // Files: B's id through A's link → 404 FILE_NOT_FOUND (GET and HEAD, with and without Range).
    for (const headers of [{}, { range: 'bytes=0-9' }] as Record<
      string,
      string
    >[]) {
      const r = await guestApi.json(
        'GET',
        `/api/s/${a.code}/files/${fileB.id}`,
        undefined,
        headers
      )

      note(
        `GET /api/s/A/files/<B file>${headers.range ? ' Range' : ''}`,
        r.status,
        r.body
      )
      expect(r.status).toBe(404)
      expect(errorCodeOf(r.body)).toBe('FILE_NOT_FOUND')
    }

    const head = await guestApi.fetch(`/api/s/${a.code}/files/${fileB.id}`, {
      method: 'HEAD'
    })

    expect(head.status).toBe(404)
    note('HEAD /api/s/A/files/<B file>', head.status)

    // Upload sessions: status, part PUT, complete, cancel — all scoped to the folder.
    const status = await guestApi.uploadStatus(a.code, uploadB.id)
    expect(status.status).toBe(404)
    expect(errorCodeOf(status.body)).toBe('UPLOAD_NOT_FOUND')
    note('GET /api/s/A/uploads/<B upload>', status.status, status.body)
    const part2 = bytes.subarray(uploadB.partSize, 2 * uploadB.partSize)
    const put = await guestApi.putPart(a.code, uploadB.id, 2, part2)
    expect(put.status).toBe(404)
    expect(errorCodeOf(put.body)).toBe('UPLOAD_NOT_FOUND')
    note('PUT /api/s/A/uploads/<B upload>/parts/2', put.status, put.body)

    const complete = await guestApi.completeUpload(
      a.code,
      uploadB.id,
      sha256Hex(bytes),
      big.crc32
    )

    expect(complete.status).toBe(404)
    expect(errorCodeOf(complete.body)).toBe('UPLOAD_NOT_FOUND')
    note(
      'POST /api/s/A/uploads/<B upload>/complete',
      complete.status,
      complete.body
    )
    // DELETE is idempotent (204 for unknown ids) but must not cancel B's session.
    expect(await guestApi.abortUpload(a.code, uploadB.id)).toBe(204)
    note(
      "DELETE /api/s/A/uploads/<B upload> (idempotent 204, B's session untouched)",
      204
    )
    const viewB = await guestApi.share(b.code)
    expect(viewB.incompleteUploads.map((u) => u.id)).toEqual([uploadB.id])
    expect(viewB.incompleteUploads[0]!.doneParts).toBe(1)

    // ZIP of A never contains B's files.
    const zipA = await guestApi.zipManifest(a.code, '')
    expect(zipA.fileCount).toBe(1)

    const sub = await guestApi.json(
      'GET',
      `/api/s/${a.code}/zip?prefix=${encodeURIComponent('secret.mov')}`
    )

    expect(sub.status).toBe(404)
    note('GET /api/s/A/zip?prefix=<B path>', sub.status, sub.body)
    // The archive bytes of A contain only A's file.
    const archA = zipA.archives[0]!
    const zipRes = await guestApi.download(archA.url)
    expect(zipRes.status).toBe(200)
    const entriesA = readZip(zipRes.body).entries.map((e) => e.name)
    expect(entriesA).toEqual(['a.mov'])
    note(
      `GET ${archA.url.replace(a.code, 'A').replace(/v=[0-9a-f]+/, 'v=…')} → entries ${JSON.stringify(entriesA)}`,
      zipRes.status
    )

    // Init in A with B's client path + fingerprints never resumes (or reveals) B's session.
    const initA = await guestApi.initUpload(
      a.code,
      KlappeApi.initRequestFor(big.uploadPath, bytes, big.mtimeMs, false)
    )

    expect(initA.status).toBe(201) // a NEW session is created (201), not a resume (200)

    const initBody = initA.body as {
      action: string
      resumed?: boolean
      upload?: { id: string; doneParts: number[] }
    }

    expect(initBody.action).toBe('upload')
    expect(initBody.resumed).toBe(false)
    expect(initBody.upload!.id).not.toBe(uploadB.id)
    expect(initBody.upload!.doneParts).toEqual([])
    note(
      "POST /api/s/A/uploads (same clientPath/fingerprints as B's session) → new session, resumed:false",
      initA.status
    )
    expect(await guestApi.abortUpload(a.code, initBody.upload!.id)).toBe(204)

    // A's view lists only A's file; B's file still downloads through B's link.
    const viewA = await guestApi.share(a.code)
    expect(viewA.files.map((f) => f.id)).toEqual([fileA.id])
    expect(viewA.incompleteUploads).toEqual([])
    expect(viewA.isOwner).toBe(false)
    expect(viewA.ownerFolderId).toBeUndefined()
    expect((await guestApi.download(fileB.downloadUrl)).status).toBe(200)

    // The owner's per-file delete is scoped to the folder id too.
    const crossDelete = await owner.json(
      'DELETE',
      `/api/admin/folders/${a.id}/files/${fileB.id}`
    )

    expect(crossDelete.status).toBe(404)
    expect(errorCodeOf(crossDelete.body)).toBe('FILE_NOT_FOUND')
    expect((await guestApi.share(b.code)).files.map((f) => f.id)).toEqual([
      fileB.id
    ])

    // The UI of A shows only A's file.
    await openShare(guestPage, new URL(a.sharePath, base).toString())
    await expectFileTree(guestPage, ['a.mov'])
    await recordEvidence(testInfo, 'scenario4-cross-transfer-a-vs-b', {
      setup:
        "folder A (file a.mov) and folder B (file secret.mov + unfinished multipart upload, 1 part done); requests use A's code with B's ids",
      requests: log,
      bAfter: {
        files: (await guestApi.share(b.code)).files.map((f) => f.path),
        incompleteUploadStillThere: viewB.incompleteUploads.map((u) => u.id)
      },
      result: 'all assertions passed'
    })
  })

  test('a wrong or revoked code is denied on every link route', async ({
    owner,
    guestApi,
    fx
  }, testInfo) => {
    test.setTimeout(180_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E revoked code'),
      expiry: { kind: 'days', days: 7 }
    })

    const file = await seedFile(
      guestApi,
      folder.code,
      fx,
      fx.one('dup1'),
      'real.mov'
    )

    const big = fx.one('resume')
    const bytes = new Uint8Array(await readFile(fx.abs(big)))

    const partial = await guestApi.uploadBytesPartially(
      folder.code,
      big.uploadPath,
      bytes,
      big.mtimeMs,
      1
    )

    if (partial.kind !== 'partial') {
      throw new Error('expected an unfinished upload')
    }

    const up = partial.upload
    const manifest = await guestApi.zipManifest(folder.code, '')

    const zipPath =
      new URL(manifest.archives[0]!.url, 'http://x').pathname +
      new URL(manifest.archives[0]!.url, 'http://x').search

    // A never-issued code (well-formed) and the folder's OLD code after "New link".
    let wrong = ''

    do {
      wrong = Array.from(
        { length: CODE_LENGTH },
        () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]
      ).join('')
    } while (wrong === folder.code)

    const renewed = await owner.json<{ code: string }>(
      'POST',
      `/api/admin/folders/${folder.id}/regenerate-code`
    )

    expect(renewed.status).toBe(200)
    const oldCode = folder.code

    const routes = (
      code: string
    ): [string, string, unknown?, Uint8Array?][] => [
      ['GET', `/api/s/${code}`],
      ['GET', `/api/s/${code}/files/${file.id}`],
      ['HEAD', `/api/s/${code}/files/${file.id}`],
      [
        'POST',
        `/api/s/${code}/uploads`,
        KlappeApi.initRequestFor('new.bin', new Uint8Array(10), 0, true)
      ],
      ['GET', `/api/s/${code}/uploads/${up.id}`],
      [
        'PUT',
        `/api/s/${code}/uploads/${up.id}/parts/2`,
        undefined,
        bytes.subarray(up.partSize, 2 * up.partSize)
      ],
      [
        'POST',
        `/api/s/${code}/uploads/${up.id}/complete`,
        { sha256: '0'.repeat(64), crc32: 0 }
      ],
      ['DELETE', `/api/s/${code}/uploads/${up.id}`],
      ['GET', `/api/s/${code}/zip`],
      ['GET', zipPath.replace(folder.code, code)]
    ]

    const results: {
      which: string
      method: string
      route: string
      status: number
      code?: string
    }[] = []

    for (const [which, code] of [
      ['never-issued', wrong],
      ['revoked (old code after New link)', oldCode]
    ] as const) {
      for (const [method, path, body, raw] of routes(code)) {
        let status: number
        let errCode: string | undefined

        if (method === 'PUT') {
          const r = await guestApi.putPart(code, up.id, 2, raw!)
          status = r.status
          errCode = errorCodeOf(r.body)
        } else if (method === 'HEAD') {
          const r = await guestApi.fetch(path, { method })
          await r.arrayBuffer()
          status = r.status
        } else {
          const r = await guestApi.json(method, path, body)
          status = r.status
          errCode = errorCodeOf(r.body)
        }

        results.push({
          which,
          method,
          route: path.replace(code, '<code>'),
          status,
          code: errCode
        })
        expect(status, `${which} ${method} ${path}`).toBe(404)

        if (method !== 'HEAD') {
          expect(errCode, `${which} ${method} ${path}`).toBe('LINK_INVALID')
        }
      }
    }

    // Nothing changed for the real link: the unfinished upload is intact (DELETE was denied), file downloads.
    const view = await guestApi.share(renewed.body.code)
    expect(view.incompleteUploads.map((u) => [u.id, u.doneParts])).toEqual([
      [up.id, 1]
    ])
    expect(view.files.map((f) => f.path)).toEqual(['real.mov'])

    const ok = await guestApi.download(
      `/api/s/${renewed.body.code}/files/${file.id}`
    )

    expect(ok.status).toBe(200)
    await recordEvidence(testInfo, 'scenario4-cross-transfer-wrong-code', {
      results,
      afterwards: {
        newCodeWorks: ok.status,
        uploadStillIntact: { id: up.id, doneParts: 1 }
      },
      result:
        'all assertions passed: every route answered 404 LINK_INVALID (HEAD: 404, no body)'
    })
  })

  test('guests have no owner rights and cannot delete completed files', async ({
    owner,
    guestApi,
    fx
  }) => {
    const a = await owner.createFolder({
      name: uniqueName('E2E guest rights'),
      expiry: { kind: 'days', days: 7 }
    })

    const file = await seedFile(guestApi, a.code, fx, fx.one('dup1'))

    for (const [method, path] of [
      ['GET', '/api/admin/folders'],
      ['GET', `/api/admin/folders/${a.id}`],
      ['PATCH', `/api/admin/folders/${a.id}`],
      ['DELETE', `/api/admin/folders/${a.id}`],
      ['POST', `/api/admin/folders/${a.id}/regenerate-code`],
      ['DELETE', `/api/admin/folders/${a.id}/files/${file.id}`],
      ['GET', '/api/admin/settings']
    ] as const) {
      const r = await guestApi.json(
        method,
        path,
        method === 'PATCH' ? { name: 'hijacked' } : undefined
      )

      expect(r.status, `${method} ${path}`).toBe(401)
      expect(errorCodeOf(r.body)).toBe('UNAUTHORIZED')
    }

    // A forged cookie is not a session.
    const forged = await guestApi.json('GET', '/api/admin/folders', undefined, {
      cookie: 'klappe_owner=v1.1.0.9999999999999.AAAA'
    })

    expect(forged.status).toBe(401)

    // No guest route deletes a completed file.
    const del = await guestApi.fetch(`/api/s/${a.code}/files/${file.id}`, {
      method: 'DELETE'
    })

    expect([404, 405]).toContain(del.status)
    await del.arrayBuffer()
    expect((await guestApi.share(a.code)).files.map((f) => f.id)).toEqual([
      file.id
    ])

    // A share view never reveals owner data to a guest, even for the owner's own folder.
    const view = await guestApi.share(a.code)
    expect(view.isOwner).toBe(false)
    expect(view.ownerFolderId).toBeUndefined()
    // … but does for the owner.
    const ownerView = await owner.share(a.code)
    expect(ownerView.isOwner).toBe(true)
    expect(ownerView.ownerFolderId).toBe(a.id)
  })

  test('a foreign Origin cannot make state-changing requests', async ({
    guestApi,
    owner
  }) => {
    const a = await owner.createFolder({
      name: uniqueName('E2E origin'),
      expiry: { kind: 'days', days: 7 }
    })

    const r = await owner.json(
      'PATCH',
      `/api/admin/folders/${a.id}`,
      { name: 'evil' },
      { origin: 'https://evil.example' }
    )

    expect(r.status).toBe(403)
    expect(errorCodeOf(r.body)).toBe('FORBIDDEN_ORIGIN')

    const init = await guestApi.json(
      'POST',
      `/api/s/${a.code}/uploads`,
      {
        clientPath: 'x.bin',
        size: 0,
        lastModified: 0,
        firstPartSha256: SHA256_EMPTY,
        lastPartSha256: SHA256_EMPTY
      },
      { origin: 'null' }
    )

    expect(init.status).toBe(403)
    expect((await owner.getFolder(a.id)).name).not.toBe('evil')
  })
})
