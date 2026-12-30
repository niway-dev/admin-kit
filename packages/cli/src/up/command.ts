// `admin-kit up`: flags, checks and terminal output. This part ships in
// `dist/cli.js` and runs on Node, so it imports the server only after it knows
// there is a Bun to run it on.

import { FEATURE_KEY_PATTERN, MAX_KEY_LENGTH, MAX_REGISTRY_SIZE } from '@admin-kit/features/model'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { Io } from '../types'
import type { RunningServer, ServerConfig } from './server'
import { BASE_PATH, COOKIE_SAFE, isLoopback } from './shared'

export const UP_OPTIONS = {
  db: { type: 'string' },
  port: { type: 'string' },
  host: { type: 'string' },
  'allow-remote': { type: 'boolean' },
  feature: { type: 'string', multiple: true },
  token: { type: 'string' },
  secret: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const

const DEFAULT_DB = './admin-kit.sqlite'
const DEFAULT_PORT = 4000
const DEFAULT_HOST = '127.0.0.1'
const MIN_LENGTH = 32

export const NEEDS_BUN = 'admin-kit up needs Bun: run "bunx --bun niway-admin-kit up"'

/** What `up` needs from the process, replaceable in tests. */
export type UpRuntime = {
  isBun(): boolean
  load(): Promise<{ startServer(config: ServerConfig): RunningServer }>
  /** Resolves on the signal that should stop the server. Called before the banner is printed. */
  stopped(): Promise<void>
}

export function signalled(): Promise<void> {
  return new Promise((done) => {
    const stop = () => {
      // The other one too: a second signal then ends a shutdown that hangs.
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      done()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
}

/** A wildcard address cannot be opened, so the printed link points at this machine. */
function originOf(host: string, port: number): string {
  const shown = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host
  return `http://${shown.includes(':') ? `[${shown}]` : shown}:${port}`
}

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
const random = () => randomBytes(32).toString('base64url')

/** Runs `admin-kit up` until a signal; 0 stopped cleanly, 1 could not run, 2 usage error. */
export async function runUp(
  argv: readonly string[],
  usage: string,
  io: Io,
  runtime: UpRuntime,
): Promise<number> {
  const usageError = (message: string) => {
    io.writeError(`admin-kit: ${message}\nRun \`admin-kit --help\` for the options.`)
    return 2
  }

  let parsed
  try {
    parsed = parseArgs({ args: [...argv], allowPositionals: true, options: UP_OPTIONS })
  } catch (error) {
    return usageError((error as Error).message)
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.write(usage)
    return 0
  }
  if (positionals.length > 1) return usageError(`up takes no argument: ${positionals[1]}`)

  const port = values.port ?? String(DEFAULT_PORT)
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65_535) {
    return usageError(`--port must be a number up to 65535, not "${port}"`)
  }
  const host = values.host ?? DEFAULT_HOST
  if (!host) return usageError('--host must not be empty')
  if (!isLoopback(host) && !values['allow-remote']) {
    return usageError(`--host ${host} is reachable from other machines; add --allow-remote`)
  }
  const db = values.db ?? DEFAULT_DB
  if (!db) return usageError('--db must not be empty')

  // The add-ons' own rules, checked here so a bad key leaves no database behind.
  const features = [...new Set(values.feature)]
  const badKey = features.find(
    (key) => key.length > MAX_KEY_LENGTH || !FEATURE_KEY_PATTERN.test(key),
  )
  if (badKey !== undefined) {
    return usageError(
      `--feature "${badKey}" must be lowercase letters, digits and dashes, start with a letter, and be at most ${MAX_KEY_LENGTH} characters`,
    )
  }
  if (features.length > MAX_REGISTRY_SIZE) {
    return usageError(`--feature can be given for at most ${MAX_REGISTRY_SIZE} keys`)
  }

  // An empty variable is the same as an unset one.
  const fromEnv = io.env.ADMIN_KIT_TOKEN || undefined
  const token = values.token ?? fromEnv ?? random()
  if (token.length < MIN_LENGTH || !COOKIE_SAFE.test(token)) {
    return usageError(
      `the token needs at least ${MIN_LENGTH} characters, without spaces, quotes, commas, semicolons or backslashes`,
    )
  }
  const secret = values.secret ?? (io.env.ADMIN_KIT_SECRET || undefined) ?? random()
  if (secret.length < MIN_LENGTH) {
    return usageError(`the secret needs at least ${MIN_LENGTH} characters`)
  }

  if (!runtime.isBun()) {
    io.writeError(NEEDS_BUN)
    return 1
  }

  const config: ServerConfig = {
    db: db === ':memory:' ? db : resolve(io.cwd, db),
    host,
    port: Number(port),
    features,
    token,
    secret,
    // Other names are only expected with --allow-remote, say behind a proxy.
    loopbackOnly: isLoopback(host) && !values['allow-remote'],
  }
  let server: RunningServer
  try {
    server = (await runtime.load()).startServer(config)
  } catch (error) {
    io.writeError(
      (error as { code?: string }).code === 'EADDRINUSE'
        ? `admin-kit up: port ${config.port} is already in use. Stop what is using it, or pass --port <n>.`
        : `admin-kit up: could not start on ${config.db}: ${(error as Error).message}`,
    )
    return 1
  }

  const stopped = runtime.stopped()
  if (!isLoopback(host)) {
    io.writeError(
      'Warning: the token travels over plain HTTP, and the public endpoints need none. ' +
        'Reach this server through an SSH tunnel, Tailscale or a TLS proxy.',
    )
  }
  if (values.token === undefined && fromEnv !== undefined) {
    io.writeError('Using the token from ADMIN_KIT_TOKEN, not a new one.')
  }
  const origin = originOf(host, server.port)
  io.write(`Admin Kit is running on ${config.db}

Panel (the link signs you in):
  ${origin}/?token=${encodeURIComponent(token)}

For the operator commands, in another terminal:
  export ADMIN_KIT_URL=${quoted(origin)}
  export ADMIN_KIT_BASE_PATH=${quoted(BASE_PATH)}
  export ADMIN_KIT_TOKEN=${quoted(token)}

Press Ctrl+C to stop.`)

  await stopped
  await server.stop()
  return 0
}
