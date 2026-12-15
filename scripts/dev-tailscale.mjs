/**
 * Starts `vite dev` on a free local port and shares it on the tailnet with a foreground
 * `tailscale serve` session on the same HTTPS port. Ending this process (Ctrl+C, terminal closed)
 * stops both, and Tailscale drops the mapping with its foreground session. Never uses --bg or Funnel.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'

/** 5199 stays reserved for `pnpm dev` and the Playwright suite. */
const FIRST_PORT = 5200

function tailscaleJson(args) {
  try {
    return JSON.parse(
      execFileSync('tailscale', [...args, '--json'], {
        encoding: 'utf8',
        timeout: 10_000
      })
    )
  } catch (error) {
    throw new Error(
      `\`tailscale ${args.join(' ')}\` failed. Is Tailscale installed, connected and allowed to serve?\n${error.message}`
    )
  }
}

/** Ports already claimed by Serve, including other foreground sessions. */
function servedPorts(config, ports = new Set()) {
  for (const port of Object.keys(config?.TCP ?? {})) {
    ports.add(Number(port))
  }

  for (const session of Object.values(config?.Foreground ?? {})) {
    servedPorts(session, ports)
  }

  return ports
}

function isFree(port) {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen({ host: '0.0.0.0', port, exclusive: true }, () =>
      server.close(() => resolve(true))
    )
  })
}

async function findPort(taken) {
  for (let port = FIRST_PORT; port < 65_536; port++) {
    if (!taken.has(port) && (await isFree(port))) {
      return port
    }
  }

  throw new Error(`No free port at or above ${FIRST_PORT}`)
}

const host = tailscaleJson(['status']).Self?.DNSName?.replace(/\.$/, '')

if (!host) {
  throw new Error('Tailscale is not connected: no DNS name for this machine.')
}

const port =
  Number(process.env.PORT) ||
  (await findPort(servedPorts(tailscaleJson(['serve', 'status']))))

const children = [
  spawn(
    'vite',
    ['dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { stdio: 'inherit' }
  ),
  spawn('tailscale', ['serve', `--https=${port}`, `http://127.0.0.1:${port}`], {
    stdio: ['ignore', 'ignore', 'inherit']
  })
]

console.log(
  `\n  Local:     http://localhost:${port}\n  Tailscale: https://${host}:${port}\n`
)

let exiting = false

function shutdown(code) {
  if (exiting) {
    return
  }

  exiting = true

  for (const child of children) {
    if (child.exitCode === null) {
      child.kill('SIGTERM')
    }
  }

  setTimeout(() => process.exit(code), 3000).unref()
  Promise.all(
    children.map((child) =>
      child.exitCode === null ? new Promise((r) => child.once('exit', r)) : null
    )
  ).then(() => process.exit(code))
}

for (const child of children) {
  child.once('error', (error) => {
    console.error(`${child.spawnfile}: ${error.message}`)
    shutdown(1)
  })
  child.once('exit', (code) => {
    if (!exiting) {
      console.error(
        `${child.spawnfile} exited (${code ?? 'signal'}); stopping.`
      )
    }

    shutdown(code ?? 1)
  })
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => shutdown(0))
}
