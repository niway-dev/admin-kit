// The Bun entry of `admin-kit up`, built to `dist/up/server.js` and loaded by
// the CLI with a dynamic import, so no other command loads Hono, Drizzle or
// `bun:sqlite`. It only opens the database and listens.

import { sqliteMigrationSql } from '@admin-kit/core/adapters/drizzle'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { fileURLToPath } from 'node:url'
import { createUpApp, upModels } from './app'
import { closeDatabase } from './shared'

// Relative to `dist/up/server.js`. The stylesheet and fonts are the package's own.
const PANEL_DIR = fileURLToPath(new URL('./panel/', import.meta.url))
const ASSETS_DIR = fileURLToPath(new URL('../', import.meta.url))

export type ServerConfig = {
  /** A file path, or `:memory:`. */
  db: string
  host: string
  port: number
  features: readonly string[]
  token: string
  secret: string
  loopbackOnly: boolean
}

export type RunningServer = {
  /** The port it listens on, which differs from the asked one only for 0. */
  port: number
  stop(): Promise<void>
}

type Bun = {
  serve(options: {
    hostname: string
    port: number
    development: boolean
    fetch(request: Request): Promise<Response>
    error(error: Error): Response
  }): { port: number; stop(closeActiveConnections: boolean): Promise<void> }
}

export function startServer(config: ServerConfig): RunningServer {
  const sqlite = new Database(config.db)
  const onFile = config.db !== ':memory:'
  let server: ReturnType<Bun['serve']> | undefined
  try {
    if (onFile) {
      sqlite.exec('PRAGMA busy_timeout = 5000')
      sqlite.exec('PRAGMA journal_mode = WAL')
    }
    for (const statement of sqliteMigrationSql(upModels(config.features))) sqlite.exec(statement)
    // Built once the port is known, which names the cookie. No request is
    // handled before this function returns.
    let app: (request: Request) => Promise<Response>
    server = (globalThis as unknown as { Bun: Bun }).Bun.serve({
      hostname: config.host,
      port: config.port,
      development: false,
      fetch: (request) => app(request),
      error(error) {
        console.error('admin-kit: request failed', error)
        return new Response('Internal server error', { status: 500 })
      },
    })
    const listening = server
    app = createUpApp({
      db: drizzle(sqlite),
      token: config.token,
      secret: config.secret,
      port: listening.port,
      loopbackOnly: config.loopbackOnly,
      features: config.features,
      panelDir: PANEL_DIR,
      assetsDir: ASSETS_DIR,
    })
    return {
      port: listening.port,
      async stop() {
        try {
          await listening.stop(true)
        } finally {
          closeDatabase(sqlite, onFile)
        }
      },
    }
  } catch (error) {
    // It may already be listening, which would keep the process alive.
    server?.stop(true)
    sqlite.close()
    throw error
  }
}
