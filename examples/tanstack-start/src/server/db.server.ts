import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { resolve } from 'node:path'
import * as schema from '../db/schema'

// Server-only (the .server.ts suffix keeps it out of the client bundle).
// The migrations live next to package.json, and every script and the server
// run from there, so a path relative to the working directory survives the
// build, which moves this file.
const MIGRATIONS = process.env.MIGRATIONS_DIR ?? resolve(process.cwd(), 'drizzle')

/** Opens a libSQL database and applies the committed migrations to it. */
export async function createDb(url: string) {
  const db = drizzle(createClient({ url }), { schema })
  await migrate(db, { migrationsFolder: MIGRATIONS })
  return db
}

export type Db = Awaited<ReturnType<typeof createDb>>
export { schema }
