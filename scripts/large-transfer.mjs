#!/usr/bin/env node
/**
 * ≥ 50 GB local transfer proof.
 *
 * Against a running `pnpm dev` (or one this script starts with --start-server) it:
 *   1. generates one pseudo-random file of --size in --dir, streaming (AES-256-CTR keystream, so the
 *      bytes are incompressible and the file can never be stored sparse; 1× disk), computing its
 *      SHA-256 and CRC-32 on the way;
 *   2. logs in as owner and creates a folder for it;
 *   3. uploads it through the real HTTP API (Node fetch, --parallel part PUTs, the browser engine's
 *      protocol: fingerprints, X-Part-Sha256, X-Part-Md5, X-Upload-Client) in a CHILD process, SIGKILLs that child
 *      at --kill-at of the parts (optionally also restarts the dev server), then starts a new child that
 *      must resume: init answers `resumed: true`, only missing parts are sent, no part is answered
 *      "already_done", and the server-recorded SHA-256 equals the generated one;
 *   4. downloads the file with Range requests in --download-chunk chunks (If-Range = ETag), cuts one
 *      response off mid-body and resumes it from the exact byte offset, and verifies the SHA-256
 *      streaming (nothing is written to disk);
 *   5. reports throughput, peak RSS of the client processes and of the dev server process tree, disk
 *      usage (free space low-water mark, growth of .wrangler/state), then deletes the generated file
 *      and the folder (and runs the cron past the R2 grace period so local R2 is purged).
 *
 * Usage:
 *   node scripts/large-transfer.mjs --size 50G [--dir /mnt/scratch] [options]
 *
 * Options:
 *   --size <n>[K|M|G|T|KB|MB|GB|TB]  file size (binary units without "B", decimal with "B"; default 50G)
 *   --dir <path>               where the file is generated (default: OS temp dir)
 *   --base-url <url>           dev server (default http://localhost:5199)
 *   --parallel <n>             part PUTs in flight (default 4)
 *   --kill-at <0..1>           fraction of parts stored before the upload client is killed (default 0.5)
 *   --restart-server           also stop and restart the dev server while the client is down
 *                              (requires --start-server)
 *   --start-server             run `pnpm db:migrate:local` + `pnpm dev` for the duration of the run
 *   --server-pid <pid>         dev server PID for memory sampling (default: found via the listening port)
 *   --state-dir <path>         local Wrangler/Miniflare state to measure (default .wrangler/state)
 *   --download-chunk <size>    Range chunk size for the download pass (default 4G)
 *   --interrupt-at <0..1>      where the download is cut off and resumed (default 0.37)
 *   --seed <text>              content seed (default "klappe-large-transfer")
 *   --report <file>            also write the JSON report here
 *   --events-log <file>        append every upload-child event (part numbers, statuses, timings) as JSONL
 *   --keep-file                do not delete the generated file
 *   --keep-folder              do not delete the folder (and skip the purge)
 *   --force                    run even if free disk space looks insufficient
 *
 * The owner password comes from KLAPPE_OWNER_PASSWORD or OWNER_PASSWORD in .dev.vars.
 * Exit code 0 = every check passed.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  statfsSync,
  writeFileSync
} from 'node:fs'
import { open, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'

const KiB = 1024
const MiB = 1024 * KiB
const GiB = 1024 * MiB

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)

const SELF = fileURLToPath(import.meta.url)

// Protocol constants (mirrors src/shared/constants.ts; kept in sync by the E2E/unit suites).
const MIN_PART_BYTES = 16 * MiB
const MAX_PART_BYTES = 90 * MiB
const MAX_PARTS = 10_000

function partSizeFor(size) {
  const perPart = Math.ceil(size / MAX_PARTS)

  return Math.min(
    MAX_PART_BYTES,
    Math.max(MIN_PART_BYTES, Math.ceil(perPart / MiB) * MiB)
  )
}

function partCountFor(size, partSize) {
  return Math.max(1, Math.ceil(size / partSize))
}

function partRange(size, n, partSize) {
  const start = (n - 1) * partSize

  return { start, end: Math.min(size, start + partSize) }
}

// ---- small utils ----------------------------------------------------------------------------------

function parseSize(text) {
  const m = /^(\d+(?:\.\d+)?)\s*([kmgt]?)(i?b?)$/i.exec(String(text).trim())

  if (!m) {
    throw new Error(`invalid size: ${text}`)
  }

  const n = Number(m[1])
  const unit = m[2].toLowerCase()
  const decimal = m[3].toLowerCase() === 'b' && unit !== ''
  const base = decimal ? 1000 : 1024
  const exp = { '': 0, k: 1, m: 2, g: 3, t: 4 }[unit]

  return Math.round(n * base ** exp)
}

function fmtBytes(n) {
  if (n >= GiB) {
    return `${(n / GiB).toFixed(2)} GiB`
  }

  if (n >= MiB) {
    return `${(n / MiB).toFixed(1)} MiB`
  }

  if (n >= KiB) {
    return `${(n / KiB).toFixed(1)} KiB`
  }

  return `${n} B`
}

function fmtRate(bytes, ms) {
  return ms > 0 ? `${(bytes / MiB / (ms / 1000)).toFixed(1)} MiB/s` : 'n/a'
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function log(msg) {
  process.stderr.write(
    `[large-transfer ${new Date().toISOString().slice(11, 19)}] ${msg}\n`
  )
}

function parseDotEnv(text) {
  const out = {}

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()

    if (!line || line.startsWith('#')) {
      continue
    }

    const eq = line.indexOf('=')

    if (eq <= 0) {
      continue
    }

    let v = line.slice(eq + 1).trim()

    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1)
    }

    out[line.slice(0, eq).trim()] = v
  }

  return out
}

function ownerPassword() {
  if (process.env.KLAPPE_OWNER_PASSWORD) {
    return process.env.KLAPPE_OWNER_PASSWORD
  }

  const file = path.join(repoRoot, '.dev.vars')

  const v = existsSync(file)
    ? parseDotEnv(readFileSync(file, 'utf8')).OWNER_PASSWORD
    : undefined

  if (!v) {
    throw new Error(
      'owner password not found: set KLAPPE_OWNER_PASSWORD or OWNER_PASSWORD in .dev.vars'
    )
  }

  return v
}

function randomClientIp() {
  const b = randomBytes(3)

  return `198.${18 + (b[0] & 1)}.${b[1]}.${Math.max(1, b[2])}`
}

// ---- HTTP client ------------------------------------------------------------------------------------

function isLocal(baseURL) {
  const host = new URL(baseURL).hostname

  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}

class Api {
  constructor(baseURL, clientIp, cookie) {
    this.baseURL = baseURL
    this.clientIp = clientIp
    this.cookie = cookie
  }
  async fetch(p, init = {}) {
    const headers = new Headers(init.headers)

    // A per-run client key keeps the local rate limiter apart from other runs. Cloudflare's edge
    // refuses requests that set this header (error 1000), so it is only sent to a local server.
    if (isLocal(this.baseURL)) {
      headers.set('CF-Connecting-IP', this.clientIp)
    }

    if (this.cookie) {
      headers.set('cookie', this.cookie)
    }

    return fetch(new URL(p, this.baseURL), {
      redirect: 'manual',
      ...init,
      headers
    })
  }
  async json(method, p, body) {
    const res = await this.fetch(p, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })

    const text = await res.text()
    let parsed = null

    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = text
    }

    return { status: res.status, body: parsed, headers: res.headers }
  }
  async ok(method, p, body, expected) {
    const r = await this.json(method, p, body)

    const good =
      expected === undefined
        ? r.status >= 200 && r.status < 300
        : r.status === expected

    if (!good) {
      throw new Error(`${method} ${p} → ${r.status} ${JSON.stringify(r.body)}`)
    }

    return r.body
  }
}

async function login(baseURL, clientIp) {
  const api = new Api(baseURL, clientIp)

  const res = await api.fetch('/api/owner/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: ownerPassword() })
  })

  if (res.status !== 204) {
    throw new Error(`owner login → ${res.status} ${await res.text()}`)
  }

  const sc = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('klappe_owner='))

  if (!sc) {
    throw new Error('owner login: no klappe_owner cookie')
  }

  return new Api(baseURL, clientIp, sc.split(';')[0])
}

async function healthy(baseURL) {
  try {
    const r = await fetch(new URL('/api/health', baseURL))
    await r.arrayBuffer()

    return r.status === 200
  } catch {
    return false
  }
}

// ---- process / memory / disk sampling ---------------------------------------------------------------

/** pid → { ppid, rssKb } for every process (Linux /proc, else `ps`). */
function processTable() {
  const table = new Map()

  if (existsSync('/proc/self/status')) {
    for (const name of readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) {
        continue
      }

      try {
        const status = readFileSync(`/proc/${name}/status`, 'utf8')
        const ppid = Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0)
        const rssKb = Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0)
        const hwmKb = Number(/^VmHWM:\s+(\d+)/m.exec(status)?.[1] ?? 0)
        table.set(Number(name), { ppid, rssKb, hwmKb })
      } catch {
        // process vanished
      }
    }

    return table
  }

  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], {
    encoding: 'utf8'
  })

  for (const line of (r.stdout ?? '').split('\n')) {
    const [pid, ppid, rss] = line.trim().split(/\s+/).map(Number)

    if (pid) {
      table.set(pid, { ppid, rssKb: rss || 0, hwmKb: 0 })
    }
  }

  return table
}

function treeOf(table, rootPid) {
  const out = new Set([rootPid])
  let grew = true

  while (grew) {
    grew = false

    for (const [pid, p] of table) {
      if (!out.has(pid) && out.has(p.ppid)) {
        out.add(pid)
        grew = true
      }
    }
  }

  return [...out].filter((pid) => table.has(pid))
}

function findListeningPid(port) {
  const ss = spawnSync('ss', ['-ltnpH', `sport = :${port}`], {
    encoding: 'utf8'
  })

  const m = /pid=(\d+)/.exec(ss.stdout ?? '')

  if (m) {
    return Number(m[1])
  }

  const lsof = spawnSync('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN'], {
    encoding: 'utf8'
  })

  const pid = Number((lsof.stdout ?? '').trim().split('\n')[0])

  return pid > 0 ? pid : null
}

function dirSizeBytes(dir) {
  if (!existsSync(dir)) {
    return 0
  }

  const du = spawnSync('du', ['-sk', dir], { encoding: 'utf8' })
  const kb = Number((du.stdout ?? '').split(/\s/)[0])

  return Number.isFinite(kb) ? kb * KiB : 0
}

function freeBytes(dir) {
  const s = statfsSync(dir)

  return Number(s.bavail) * Number(s.bsize)
}

class Sampler {
  constructor({ serverRoots, clientRoots, diskDirs }) {
    this.serverRoots = serverRoots // () => pid[]
    this.clientRoots = clientRoots // () => pid[]
    this.diskDirs = diskDirs
    this.peakServerRss = 0
    this.peakClientRss = 0
    this.serverHwm = new Map()
    this.minFree = new Map(diskDirs.map((d) => [d, freeBytes(d)]))
    this.timer = null
  }
  sample() {
    const table = processTable()

    const sum = (roots) => {
      const pids = new Set(roots.flatMap((r) => treeOf(table, r)))
      let kb = 0

      for (const pid of pids) {
        kb += table.get(pid)?.rssKb ?? 0
      }

      return { bytes: kb * KiB, pids }
    }

    const server = sum(this.serverRoots())
    const client = sum(this.clientRoots())
    this.peakServerRss = Math.max(this.peakServerRss, server.bytes)
    this.peakClientRss = Math.max(this.peakClientRss, client.bytes)

    for (const pid of server.pids) {
      const hwm = (table.get(pid)?.hwmKb ?? 0) * KiB

      if (hwm > (this.serverHwm.get(pid) ?? 0)) {
        this.serverHwm.set(pid, hwm)
      }
    }

    for (const d of this.diskDirs) {
      try {
        this.minFree.set(d, Math.min(this.minFree.get(d), freeBytes(d)))
      } catch {
        // dir removed
      }
    }
  }
  start(intervalMs = 1000) {
    this.sample()
    this.timer = setInterval(() => this.sample(), intervalMs)
    this.timer.unref()
  }
  stop() {
    if (this.timer) {
      clearInterval(this.timer)
    }

    this.sample()
  }
}

// ---- dev server management ----------------------------------------------------------------------------

function startServer(baseURL) {
  const port = new URL(baseURL).port || '80'
  log(`starting dev server on port ${port} (pnpm db:migrate:local && pnpm dev)`)

  const child = spawn('sh', ['-c', 'pnpm db:migrate:local && pnpm dev'], {
    cwd: repoRoot,
    detached: true,
    stdio: ['ignore', 'ignore', 'inherit']
  })

  return child
}

async function waitHealthy(baseURL, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (await healthy(baseURL)) {
      return
    }

    await sleep(500)
  }

  throw new Error(`dev server at ${baseURL} did not become healthy`)
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) {
    return
  }

  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    return
  }

  const deadline = Date.now() + 15_000

  while (Date.now() < deadline && child.exitCode === null) {
    await sleep(200)
  }

  if (child.exitCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // gone
    }
  }
}

// ---- generation -------------------------------------------------------------------------------------

async function generateFile(file, size, seed) {
  const key = createHash('sha256').update(`key:${seed}`).digest()
  const iv = createHash('sha256').update(`iv:${seed}`).digest().subarray(0, 16)
  const cipher = createCipheriv('aes-256-ctr', key, iv)
  const zero = Buffer.alloc(8 * MiB)
  const hash = createHash('sha256')
  let crc = 0
  const fh = await open(file, 'w')
  const started = Date.now()
  let lastLog = started

  try {
    let written = 0

    while (written < size) {
      const n = Math.min(zero.length, size - written)

      const chunk = cipher.update(
        n === zero.length ? zero : zero.subarray(0, n)
      )

      hash.update(chunk)
      crc = crc32(chunk, crc)
      let off = 0

      while (off < chunk.length) {
        const { bytesWritten } = await fh.write(
          chunk,
          off,
          chunk.length - off,
          written + off
        )

        off += bytesWritten
      }

      written += n

      if (Date.now() - lastLog > 10_000) {
        lastLog = Date.now()
        log(
          `  generated ${fmtBytes(written)} / ${fmtBytes(size)} (${fmtRate(written, Date.now() - started)})`
        )
      }
    }

    await fh.sync()
  } finally {
    await fh.close()
  }

  return {
    sha256: hash.digest('hex'),
    crc32: crc >>> 0,
    ms: Date.now() - started
  }
}

async function readPart(fh, size, n, partSize, buf) {
  const { start, end } = partRange(size, n, partSize)
  const len = end - start
  let off = 0

  while (off < len) {
    const { bytesRead } = await fh.read(buf, off, len - off, start + off)

    if (bytesRead === 0) {
      throw new Error(`short read at part ${n}`)
    }

    off += bytesRead
  }

  return buf.subarray(0, len)
}

// ---- upload child ---------------------------------------------------------------------------------------

/**
 * Child process: init (resume-aware) and upload the missing parts with `parallel` PUTs in flight,
 * then complete. Emits JSON lines on stdout: init / sending / part / done / error.
 */
async function childUpload(stateFile) {
  const st = JSON.parse(await readFile(stateFile, 'utf8'))
  const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
  const api = new Api(st.baseURL, st.clientIp)
  const partSize = partSizeFor(st.size)
  const count = partCountFor(st.size, partSize)
  const fh = await open(st.file, 'r')

  const bufs = Array.from({ length: st.parallel }, () =>
    Buffer.allocUnsafe(partSize)
  )

  try {
    const first = createHash('sha256')
      .update(await readPart(fh, st.size, 1, partSize, bufs[0]))
      .digest('hex')

    const last = createHash('sha256')
      .update(await readPart(fh, st.size, count, partSize, bufs[0]))
      .digest('hex')

    const initReq = {
      clientPath: st.clientPath,
      size: st.size,
      lastModified: st.lastModified,
      partSize,
      firstPartSha256: first,
      lastPartSha256: last
    }

    const init = await api.json('POST', `/api/s/${st.code}/uploads`, initReq)

    if (init.status >= 300 || init.body?.action !== 'upload') {
      throw new Error(`init → ${init.status} ${JSON.stringify(init.body)}`)
    }

    const up = init.body.upload
    emit({
      type: 'init',
      resumed: init.body.resumed,
      uploadId: up.id,
      partSize: up.partSize,
      partCount: up.partCount,
      doneParts: up.doneParts
    })

    if (up.partSize !== partSize) {
      throw new Error(`server part size ${up.partSize} != ${partSize}`)
    }

    const done = new Set(up.doneParts)
    const queue = []

    for (let n = 1; n <= up.partCount; n++) {
      if (!done.has(n)) {
        queue.push(n)
      }
    }

    let peakRss = process.memoryUsage().rss

    const worker = async (buf) => {
      for (;;) {
        const n = queue.shift()

        if (n === undefined) {
          return
        }

        const body = await readPart(fh, st.size, n, partSize, buf)
        const sha = createHash('sha256').update(body).digest('hex')
        const md5 = createHash('md5').update(body).digest('hex')

        for (let attempt = 1; ; attempt++) {
          emit({ type: 'sending', n, bytes: body.length, attempt })
          const t0 = Date.now()
          let res

          try {
            res = await api.fetch(
              `/api/s/${st.code}/uploads/${up.id}/parts/${n}`,
              {
                method: 'PUT',
                headers: {
                  'X-Part-Sha256': sha,
                  'X-Part-Md5': md5,
                  'X-Upload-Client': st.clientId,
                  'content-type': 'application/octet-stream'
                },
                body
              }
            )
          } catch (err) {
            if (attempt >= 8) {
              throw err
            }

            emit({ type: 'retry', n, reason: String(err), attempt })
            await sleep(Math.min(30_000, 1000 * 2 ** attempt))
            continue
          }

          const text = await res.text()
          let parsed = null

          try {
            parsed = JSON.parse(text)
          } catch {
            parsed = text
          }

          peakRss = Math.max(peakRss, process.memoryUsage().rss)

          if (res.status === 200) {
            emit({
              type: 'part',
              n,
              status: parsed.status,
              bytes: body.length,
              ms: Date.now() - t0,
              rss: peakRss
            })
            break
          }

          const code = parsed?.error?.code

          const retryable =
            res.status >= 500 ||
            code === 'PART_IN_PROGRESS' ||
            res.status === 429

          if (!retryable || attempt >= 8) {
            throw new Error(`PUT part ${n} → ${res.status} ${text}`)
          }

          emit({ type: 'retry', n, status: res.status, code, attempt })
          await sleep(
            code === 'PART_IN_PROGRESS'
              ? 5000
              : Math.min(30_000, 1000 * 2 ** attempt)
          )
        }
      }
    }

    await Promise.all(bufs.map((b) => worker(b)))

    const complete = await api.json(
      'POST',
      `/api/s/${st.code}/uploads/${up.id}/complete`,
      { sha256: st.sha256, crc32: st.crc32 }
    )

    if (complete.status !== 200) {
      throw new Error(
        `complete → ${complete.status} ${JSON.stringify(complete.body)}`
      )
    }

    emit({ type: 'done', file: complete.body.file, rss: peakRss })
  } finally {
    await fh.close()
  }
}

/**
 * Starts one upload child. `onEvent` may return "kill" to SIGKILL it. `done` resolves with every
 * event, the exit code/signal and whether we killed it.
 */
let eventsLogFile = null

function runUploadChild(stateFile, onEvent, run = 0) {
  const child = spawn(process.execPath, [SELF, '--child-upload', stateFile], {
    stdio: ['ignore', 'pipe', 'inherit']
  })

  const done = new Promise((resolve, reject) => {
    const events = []
    let killed = false
    let buf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buf += chunk
      let nl

      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)

        if (!line.trim()) {
          continue
        }

        let ev

        try {
          ev = JSON.parse(line)
        } catch {
          continue
        }

        events.push(ev)

        if (eventsLogFile) {
          appendFileSync(
            eventsLogFile,
            `${JSON.stringify({ t: Date.now(), run, ...ev })}\n`
          )
        }

        if (!killed && onEvent(ev) === 'kill') {
          killed = true
          child.kill('SIGKILL')
        }
      }
    })
    child.on('error', reject)
    child.on('exit', (code, signal) =>
      resolve({ events, code, signal, killed })
    )
  })

  return { pid: child.pid, done }
}

// ---- download -------------------------------------------------------------------------------------------

/**
 * Downloads [0, size) in Range chunks and hashes the stream. One chunk is cut off at `interruptAt`
 * and resumed from the exact offset. Returns { sha256, ms, interruptedAt, requests }.
 */
async function rangedDownload(
  api,
  url,
  size,
  etag,
  chunkSize,
  interruptAt,
  onProgress
) {
  const hash = createHash('sha256')
  const started = Date.now()
  let offset = 0
  let interrupted = null
  const requests = []

  while (offset < size) {
    const end = Math.min(size, offset + chunkSize) - 1

    const cutHere =
      interrupted === null && interruptAt > offset && interruptAt <= end
        ? interruptAt
        : null

    const ac = new AbortController()

    const res = await api.fetch(url, {
      headers: { range: `bytes=${offset}-${end}`, 'if-range': etag },
      signal: ac.signal
    })

    const expectRange = `bytes ${offset}-${end}/${size}`
    requests.push({
      range: `bytes=${offset}-${end}`,
      status: res.status,
      contentRange: res.headers.get('content-range')
    })

    if (
      res.status !== 206 ||
      res.headers.get('content-range') !== expectRange
    ) {
      throw new Error(
        `GET ${url} range ${offset}-${end} → ${res.status} ${res.headers.get('content-range')} (expected 206 ${expectRange})`
      )
    }

    const reader = res.body.getReader()
    let pos = offset

    try {
      for (;;) {
        const { done, value } = await reader.read()

        if (done) {
          break
        }

        let chunk = value

        if (cutHere !== null && pos + chunk.length >= cutHere) {
          chunk = chunk.subarray(0, cutHere - pos)
          hash.update(chunk)
          pos += chunk.length
          interrupted = pos
          ac.abort() // simulate the connection dropping mid-body
          break
        }

        hash.update(chunk)
        pos += chunk.length
        onProgress?.(pos)
      }
    } finally {
      await reader.cancel().catch(() => undefined)
    }

    if (cutHere === null && pos !== end + 1) {
      throw new Error(
        `short body: got ${pos - offset} of ${end + 1 - offset} bytes`
      )
    }

    offset = pos // resume from exactly what we have
  }

  return {
    sha256: hash.digest('hex'),
    ms: Date.now() - started,
    interruptedAt: interrupted,
    requests: requests.length
  }
}

// ---- main -----------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const o = {
    size: 50 * GiB,
    dir: os.tmpdir(),
    baseURL: 'http://localhost:5199',
    parallel: 4,
    killAt: 0.5,
    restartServer: false,
    startServer: false,
    serverPid: null,
    stateDir: path.join(repoRoot, '.wrangler', 'state'),
    downloadChunk: 4 * GiB,
    interruptAt: 0.37,
    seed: 'klappe-large-transfer',
    report: null,
    eventsLog: null,
    keepFile: false,
    keepFolder: false,
    force: false
  }

  const need = (i) => {
    if (argv[i + 1] === undefined) {
      throw new Error(`${argv[i]} needs a value`)
    }

    return argv[i + 1]
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]

    switch (a) {
      case '--size':
        o.size = parseSize(need(i))
        i++
        break
      case '--dir':
        o.dir = path.resolve(need(i))
        i++
        break
      case '--base-url':
        o.baseURL = need(i)
        i++
        break
      case '--parallel':
        o.parallel = Math.max(1, Number(need(i)))
        i++
        break
      case '--kill-at':
        o.killAt = Number(need(i))
        i++
        break
      case '--restart-server':
        o.restartServer = true
        break
      case '--start-server':
        o.startServer = true
        break
      case '--server-pid':
        o.serverPid = Number(need(i))
        i++
        break
      case '--state-dir':
        o.stateDir = path.resolve(need(i))
        i++
        break
      case '--download-chunk':
        o.downloadChunk = parseSize(need(i))
        i++
        break
      case '--interrupt-at':
        o.interruptAt = Number(need(i))
        i++
        break
      case '--seed':
        o.seed = need(i)
        i++
        break
      case '--report':
        o.report = path.resolve(need(i))
        i++
        break
      case '--events-log':
        o.eventsLog = path.resolve(need(i))
        i++
        break
      case '--keep-file':
        o.keepFile = true
        break
      case '--keep-folder':
        o.keepFolder = true
        break
      case '--force':
        o.force = true
        break
      case '-h':
      case '--help':
        process.stdout.write(
          readFileSync(SELF, 'utf8')
            .split('*/')[0]
            .replace(/^#!.*\n\/\*\*?/, '')
            .replace(/^ \* ?/gm, '') + '\n'
        )
        process.exit(0)
        break
      default:
        throw new Error(`unknown argument ${a}`)
    }
  }

  if (!(o.killAt > 0 && o.killAt < 1)) {
    throw new Error('--kill-at must be between 0 and 1')
  }

  if (!(o.interruptAt > 0 && o.interruptAt < 1)) {
    throw new Error('--interrupt-at must be between 0 and 1')
  }

  if (o.restartServer && !o.startServer) {
    throw new Error('--restart-server requires --start-server')
  }

  if (o.size < 2 * MIN_PART_BYTES) {
    throw new Error('--size must allow at least 2 parts (≥ 32 MiB)')
  }

  if (o.size > MAX_PART_BYTES * MAX_PARTS) {
    throw new Error('--size exceeds the largest accepted file (~879 GiB)')
  }

  return o
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  eventsLogFile = o.eventsLog
  const checks = []

  const check = (name, ok, detail = '') => {
    checks.push({ name, ok: Boolean(ok), detail })
    log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  }

  const stateDir = o.stateDir
  const stateDisk = existsSync(stateDir) ? stateDir : repoRoot // where local R2 writes its copy

  const report = {
    startedAt: new Date().toISOString(),
    options: { ...o },
    checks
  }

  // Server
  let server = null

  if (!(await healthy(o.baseURL))) {
    if (!o.startServer) {
      throw new Error(
        `no dev server at ${o.baseURL} — run \`pnpm dev\` or pass --start-server`
      )
    }

    server = startServer(o.baseURL)
    await waitHealthy(o.baseURL)
  }

  const port = Number(new URL(o.baseURL).port || 80)

  const serverRoot = () => {
    if (o.serverPid) {
      return [o.serverPid]
    }

    if (server && server.exitCode === null) {
      return [server.pid]
    }

    const p = findListeningPid(port)

    return p ? [p] : []
  }

  if (serverRoot().length === 0) {
    log(
      'warning: dev server PID not found — server memory will not be reported (use --server-pid)'
    )
  }

  // Disk pre-check: the generated file + the local R2 copy (if .wrangler is on the same device).
  const free0 = freeBytes(o.dir)
  const sameDevice = (await stat(o.dir)).dev === (await stat(stateDisk)).dev
  const needed = o.size * (sameDevice ? 2 : 1) + 2 * GiB
  report.disk = {
    dir: o.dir,
    freeAtStart: free0,
    sameDeviceAsState: sameDevice,
    stateSizeAtStart: dirSizeBytes(stateDir)
  }

  if (free0 < needed && !o.force) {
    throw new Error(
      `not enough free disk in ${o.dir}: ${fmtBytes(free0)} < ${fmtBytes(needed)} needed (use --force to try anyway)`
    )
  }

  if (!sameDevice && freeBytes(stateDisk) < o.size + 2 * GiB && !o.force) {
    throw new Error(`not enough free disk for local R2 under ${stateDir}`)
  }

  let uploadChildPid = null

  const sampler = new Sampler({
    serverRoots: serverRoot,
    clientRoots: () => [
      process.pid,
      ...(uploadChildPid ? [uploadChildPid] : [])
    ],
    diskDirs: [...new Set([o.dir, stateDisk])]
  })

  sampler.start()

  const file = path.join(o.dir, `klappe-large-${o.size}-${process.pid}.bin`)
  let folder = null
  let owner = null

  try {
    // 1. Generate
    log(`generating ${fmtBytes(o.size)} → ${file}`)
    const gen = await generateFile(file, o.size, o.seed)
    const lastModified = Math.floor((await stat(file)).mtimeMs)
    report.generate = {
      bytes: o.size,
      ms: gen.ms,
      throughput: fmtRate(o.size, gen.ms),
      sha256: gen.sha256,
      crc32: gen.crc32
    }
    log(
      `generated in ${(gen.ms / 1000).toFixed(1)} s (${fmtRate(o.size, gen.ms)}), sha256 ${gen.sha256}`
    )

    // 2. Folder
    const clientIp = randomClientIp()
    owner = await login(o.baseURL, clientIp)
    const settings = await owner.ok('GET', '/api/admin/settings')
    folder = await owner.ok(
      'POST',
      '/api/admin/folders',
      {
        name: `Large transfer ${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '')}`,
        expiry: { kind: 'never' },
        quotaBytes: Math.max(
          settings.defaultQuotaBytes,
          Math.ceil(o.size * 1.1)
        )
      },
      201
    )
    log(`folder ${folder.name} → ${new URL(folder.sharePath, o.baseURL)}`)

    const partSize = partSizeFor(o.size)
    const partCount = partCountFor(o.size, partSize)
    const clientPath = path.basename(file)
    const stateFile = path.join(o.dir, `klappe-large-${process.pid}.state.json`)
    writeFileSync(
      stateFile,
      JSON.stringify({
        baseURL: o.baseURL,
        clientIp,
        code: folder.code,
        file,
        size: o.size,
        lastModified,
        clientPath,
        clientId: `large-transfer-${randomBytes(6).toString('hex')}`, // same id across restarts → own claims can be taken over
        parallel: o.parallel,
        sha256: gen.sha256,
        crc32: gen.crc32
      })
    )
    log(
      `upload: ${partCount} parts × ${fmtBytes(partSize)}, ${o.parallel} in flight; kill at ${Math.round(o.killAt * 100)}%`
    )

    // 3a. Upload until kill
    const killAfter = Math.max(1, Math.floor(partCount * o.killAt))
    const stored1 = new Set()
    let lastLog = Date.now()
    const t1 = Date.now()

    const child1 = runUploadChild(
      stateFile,
      (ev) => {
        if (ev.type === 'part' && ev.status === 'stored') {
          stored1.add(ev.n)
        }

        if (Date.now() - lastLog > 10_000) {
          lastLog = Date.now()
          log(`  run 1: ${stored1.size}/${partCount} parts`)
        }

        if (ev.type === 'error') {
          log(`  child error: ${ev.message}`)
        }

        return stored1.size >= killAfter ? 'kill' : undefined
      },
      1
    )

    uploadChildPid = child1.pid ?? null
    const run1 = await child1.done
    uploadChildPid = null
    const ms1 = Date.now() - t1

    const sentBytes1 = run1.events
      .filter((e) => e.type === 'sending')
      .reduce((s, e) => s + e.bytes, 0)

    const storedBytes1 = run1.events
      .filter((e) => e.type === 'part' && e.status === 'stored')
      .reduce((s, e) => s + e.bytes, 0)

    check(
      'upload client was killed mid-transfer',
      run1.killed && run1.signal === 'SIGKILL',
      `${stored1.size}/${partCount} parts confirmed`
    )
    report.uploadRun1 = {
      ms: ms1,
      storedParts: stored1.size,
      storedBytes: storedBytes1,
      sentBytes: sentBytes1,
      throughput: fmtRate(storedBytes1, ms1)
    }

    // 3b. Optional server restart while the client is down
    if (o.restartServer && server) {
      log('restarting the dev server')
      await stopServer(server)
      server = startServer(o.baseURL)
      await waitHealthy(o.baseURL)
      check('dev server restarted', await healthy(o.baseURL))
    }

    const mid = await new Api(o.baseURL, clientIp).ok(
      'GET',
      `/api/s/${folder.code}`
    )

    const inc = mid.incompleteUploads.find((u) => u.clientPath === clientPath)
    check(
      'unfinished session listed as incomplete (not as a file)',
      inc && !mid.files.some((f) => f.path === clientPath),
      inc ? `${inc.doneParts} parts done` : 'missing'
    )

    // 3c. Restart the client: must resume
    const t2 = Date.now()
    let stored2 = 0
    lastLog = Date.now()

    const child2 = runUploadChild(
      stateFile,
      (ev) => {
        if (ev.type === 'part') {
          stored2++
        }

        if (ev.type === 'error') {
          log(`  child error: ${ev.message}`)
        }

        if (Date.now() - lastLog > 10_000) {
          lastLog = Date.now()
          log(`  run 2: +${stored2} parts`)
        }

        return undefined
      },
      2
    )

    uploadChildPid = child2.pid ?? null
    const run2 = await child2.done
    uploadChildPid = null
    const ms2 = Date.now() - t2
    const init2 = run2.events.find((e) => e.type === 'init')
    const done2 = run2.events.find((e) => e.type === 'done')
    const parts2 = run2.events.filter((e) => e.type === 'part')

    const sent2 = new Set(
      run2.events.filter((e) => e.type === 'sending').map((e) => e.n)
    )

    const resent = [...stored1].filter((n) => sent2.has(n))
    const alreadyDone = parts2.filter((e) => e.status === 'already_done').length

    const inProgress = run2.events.filter(
      (e) => e.type === 'retry' && e.code === 'PART_IN_PROGRESS'
    ).length

    check(
      'second client exited cleanly',
      run2.code === 0 && done2,
      `exit ${run2.code}`
    )
    check(
      'init resumed the server session',
      init2?.resumed === true,
      `doneParts ${init2?.doneParts?.length}`
    )
    check(
      'every part confirmed before the kill is in doneParts',
      [...stored1].every((n) => init2?.doneParts?.includes(n))
    )
    check(
      'no completed part was sent again',
      resent.length === 0,
      resent.length
        ? `re-sent: ${resent.slice(0, 20).join(',')}`
        : `${sent2.size} parts sent in run 2`
    )

    // A part whose PUT was still in flight when the client was SIGKILLed may be finished by the server
    // after the resumed init read doneParts (the kernel had already delivered the body). Run 2 then sends
    // it once more and gets "already_done". That is not a retransmission of a confirmed part, so only
    // parts confirmed before the kill count as a failure here; the in-flight ones are reported.
    const inflightAtKill = new Set(
      run1.events
        .filter((e) => e.type === 'sending' && !stored1.has(e.n))
        .map((e) => e.n)
    )

    const alreadyDoneParts = parts2
      .filter((e) => e.status === 'already_done')
      .map((e) => e.n)

    check(
      'no part confirmed before the kill answered already_done (no retransmission)',
      alreadyDoneParts.every((n) => !stored1.has(n) && inflightAtKill.has(n)),
      `${alreadyDone} already_done: [${alreadyDoneParts.join(',')}]; in flight at kill: [${[...inflightAtKill].join(',')}]`
    )
    check(
      'parts sent in run 2 = exactly the missing ones',
      sent2.size === partCount - (init2?.doneParts?.length ?? -1)
    )
    const storedBytes2 = parts2.reduce((s, e) => s + e.bytes, 0)
    report.uploadRun2 = {
      ms: ms2,
      resumedWithParts: init2?.doneParts?.length ?? 0,
      partsSent: sent2.size,
      storedBytes: storedBytes2,
      throughput: fmtRate(storedBytes2, ms2),
      partInProgressWaits: inProgress,
      confirmedBeforeKill: [...stored1].sort((a, b) => a - b),
      inFlightAtKill: [...inflightAtKill].sort((a, b) => a - b),
      alreadyDoneInRun2: alreadyDoneParts,
      sentInRun2: [...sent2].sort((a, b) => a - b),
      childPeakRss: done2?.rss ?? null
    }
    check(
      'server SHA-256 equals the generated file',
      done2?.file?.sha256 === gen.sha256,
      done2?.file?.sha256 ?? ''
    )
    check(
      'server CRC-32 equals the generated file',
      done2?.file?.crc32 === gen.crc32
    )
    report.upload = {
      bytes: o.size,
      ms: ms1 + ms2,
      throughput: fmtRate(storedBytes1 + storedBytes2, ms1 + ms2),
      wastedBytesAtKill: Math.max(0, sentBytes1 - storedBytes1)
    }

    if (!done2?.file) {
      throw new Error(
        'the resumed upload did not complete; see the checks above'
      )
    }

    // 4. Download with Range chunks + one mid-body interruption
    const fileDto = done2.file

    const head = await new Api(o.baseURL, clientIp).fetch(fileDto.downloadUrl, {
      method: 'HEAD'
    })

    const etag = head.headers.get('etag')
    check(
      'download ETag is the strong SHA-256 validator',
      etag === `"${gen.sha256}"`,
      etag ?? ''
    )
    check(
      'download advertises byte ranges',
      head.headers.get('accept-ranges') === 'bytes'
    )
    const interruptAt = Math.floor(o.size * o.interruptAt) + 4321
    log(
      `download: ${fmtBytes(o.downloadChunk)} ranges, interrupted at byte ${interruptAt}`
    )
    let lastDl = Date.now()

    const dl = await rangedDownload(
      new Api(o.baseURL, clientIp),
      fileDto.downloadUrl,
      o.size,
      etag,
      o.downloadChunk,
      interruptAt,
      (pos) => {
        if (Date.now() - lastDl > 10_000) {
          lastDl = Date.now()
          log(`  downloaded ${fmtBytes(pos)}`)
        }
      }
    )

    check(
      'download resumed from the exact interrupted offset',
      dl.interruptedAt === interruptAt,
      `${dl.interruptedAt}`
    )
    check(
      'downloaded SHA-256 equals the generated file',
      dl.sha256 === gen.sha256
    )
    report.download = {
      bytes: o.size,
      ms: dl.ms,
      throughput: fmtRate(o.size, dl.ms),
      rangeRequests: dl.requests,
      interruptedAt: dl.interruptedAt
    }
    report.disk.stateSizeAfterTransfer = dirSizeBytes(stateDir)
  } finally {
    sampler.stop()
    report.memory = {
      clientPeakRss: sampler.peakClientRss,
      serverPeakRss: sampler.peakServerRss,
      serverPeakRssPerProcess: Object.fromEntries(
        [...sampler.serverHwm].map(([pid, b]) => [pid, b])
      )
    }
    report.disk.minFree = Object.fromEntries(sampler.minFree)
    report.disk.peakUsedInDir =
      report.disk.freeAtStart -
      (sampler.minFree.get(o.dir) ?? report.disk.freeAtStart)

    if (!o.keepFile) {
      await rm(file, { force: true })
    }

    await rm(path.join(o.dir, `klappe-large-${process.pid}.state.json`), {
      force: true
    })

    if (folder && owner && !o.keepFolder) {
      try {
        await owner.ok(
          'DELETE',
          `/api/admin/folders/${folder.id}`,
          undefined,
          204
        )

        // Run the cron past the R2 deletion grace period (2 h) so the local R2 copy is purged.
        for (let i = 0; i < 3; i++) {
          const r = await fetch(
            new URL(
              `/cdn-cgi/handler/scheduled?time=${Date.now() + 3 * 3600_000}`,
              o.baseURL
            )
          )

          await r.arrayBuffer()
        }

        report.disk.stateSizeAfterPurge = dirSizeBytes(stateDir)
      } catch (err) {
        log(`cleanup failed: ${err.message}`)
      }
    }

    await stopServer(server)
  }

  report.finishedAt = new Date().toISOString()
  report.ok = checks.every((c) => c.ok)
  const m = report.memory

  const lines = [
    '',
    'Klappe large transfer report',
    `  size              ${fmtBytes(o.size)} (${o.size} B), ${partCountFor(o.size, partSizeFor(o.size))} parts × ${fmtBytes(partSizeFor(o.size))}`,
    `  generate          ${report.generate?.throughput}`,
    `  upload run 1      ${report.uploadRun1?.storedParts} parts, ${report.uploadRun1?.throughput} (killed)`,
    `  upload run 2      resumed with ${report.uploadRun2?.resumedWithParts} parts, sent ${report.uploadRun2?.partsSent}, ${report.uploadRun2?.throughput}`,
    `  upload overall    ${report.upload?.throughput}; bytes lost at kill ${fmtBytes(report.upload?.wastedBytesAtKill ?? 0)}`,
    `  download          ${report.download?.throughput} in ${report.download?.rangeRequests} range requests`,
    `  peak RSS client   ${fmtBytes(m.clientPeakRss)} (driver + upload child)`,
    `  peak RSS server   ${fmtBytes(m.serverPeakRss)} (dev server process tree)`,
    `  disk              free at start ${fmtBytes(report.disk.freeAtStart)}, peak used in --dir ${fmtBytes(report.disk.peakUsedInDir)}`,
    `  .wrangler/state   ${fmtBytes(report.disk.stateSizeAtStart)} → ${fmtBytes(report.disk.stateSizeAfterTransfer ?? 0)}` +
      (report.disk.stateSizeAfterPurge !== undefined
        ? ` → ${fmtBytes(report.disk.stateSizeAfterPurge)} after purge`
        : ''),
    `  result            ${report.ok ? 'PASS' : 'FAIL'} (${checks.filter((c) => c.ok).length}/${checks.length} checks)`,
    ''
  ]

  process.stderr.write(lines.join('\n'))
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)

  if (o.report) {
    writeFileSync(o.report, `${JSON.stringify(report, null, 2)}\n`)
  }

  process.exitCode = report.ok ? 0 : 1
}

if (process.argv[2] === '--child-upload') {
  childUpload(process.argv[3]).catch((err) => {
    process.stdout.write(
      `${JSON.stringify({ type: 'error', message: String(err?.stack ?? err) })}\n`
    )
    process.exit(1)
  })
} else {
  main().catch((err) => {
    log(`ERROR ${err?.stack ?? err}`)
    process.exit(2)
  })
}
