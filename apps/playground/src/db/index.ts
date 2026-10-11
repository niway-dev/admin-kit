import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { fileURLToPath } from 'node:url'
import * as schema from './schema'

const MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url))

/** Opens a libSQL database and applies the committed migrations to it. */
export async function createDb(url: string) {
  const db = drizzle(createClient({ url }), { schema })
  await migrate(db, { migrationsFolder: MIGRATIONS })
  return db
}

export type Db = Awaited<ReturnType<typeof createDb>>
export { schema }
