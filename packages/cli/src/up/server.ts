// The Bun entry of `admin-kit up`, built to `dist/up/server.js` and loaded by
// the CLI with a dynamic import, so no other command loads Hono, Drizzle or
// `bun:sqlite`. It only opens the database and listens.

import { sqliteMigrationSql } from '@admin-kit/core/adapters/drizzle'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { fileURLToPath } from 'node:url'
import { createUpApp, upModels } from './app'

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
  try {
    if (onFile) {
      sqlite.exec('PRAGMA busy_timeout = 5000')
      sqlite.exec('PRAGMA journal_mode = WAL')
    }
    for (const statement of sqliteMigrationSql(upModels(config.features))) sqlite.exec(statement)
    const server = (globalThis as unknown as { Bun: Bun }).Bun.serve({
      hostname: config.host,
      port: config.port,
      development: false,
      fetch: createUpApp({
        db: drizzle(sqlite),
        token: config.token,
        secret: config.secret,
        features: config.features,
        panelDir: PANEL_DIR,
        assetsDir: ASSETS_DIR,
      }),
      error(error) {
        console.error('admin-kit: request failed', error)
        return new Response('Internal server error', { status: 500 })
      },
    })
    return {
      port: server.port,
      async stop() {
        await server.stop(true)
        // Folds the write-ahead log back in, so the file alone holds the data.
        if (onFile) sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)')
        sqlite.close()
      },
    }
  } catch (error) {
    sqlite.close()
    throw error
  }
}
