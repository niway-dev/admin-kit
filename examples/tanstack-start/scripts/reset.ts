/** Deletes the local SQLite database: `bun run reset`. The next start recreates it. */
import { rmSync } from 'node:fs'

for (const file of ['local.db', 'local.db-journal', 'local.db-shm', 'local.db-wal']) {
  rmSync(file, { force: true })
}
console.info('local.db removed')
