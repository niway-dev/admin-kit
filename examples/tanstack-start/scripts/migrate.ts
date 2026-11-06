/** Applies the committed migrations: `bun run db:migrate`. */
import { createDb } from '../src/server/db.server'

await createDb(process.env.DATABASE_URL ?? 'file:./local.db')
console.info('migrations applied')
