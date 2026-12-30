/** Where `up` mounts the API, and what the printed `ADMIN_KIT_BASE_PATH` says. */
export const BASE_PATH = '/api/admin-kit'

/** The characters a cookie value may hold, which the login's token has to be. */
export const COOKIE_SAFE = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/

const LOOPBACK = /^(localhost|::1|127(\.\d{1,3}){3})$/i

export const isLoopback = (host: string) => LOOPBACK.test(host)

/**
 * Whether a `Host` header names this machine. A page whose domain was rebound
 * to 127.0.0.1 sends its own name, so it is told apart from a local browser.
 */
export function isLoopbackHostHeader(header: string | null): boolean {
  const name = /^(?:\[(::1)\]|([^:[\]]+))(?::\d+)?$/.exec(header ?? '')
  return name !== null && isLoopback(name[1] ?? name[2]!)
}

type CheckpointedDatabase = { query(sql: string): { get(): unknown }; close(): void }

const keepWal = (reason: string) =>
  console.error(
    `admin-kit: the write-ahead log was not folded back; keep the -wal file with the database: ${reason}`,
  )

/** Closes the database. A checkpoint that does not complete is reported, and the close still happens. */
export function closeDatabase(db: CheckpointedDatabase, onFile: boolean) {
  try {
    if (onFile) {
      // Folds the write-ahead log back in, so the file alone holds the data.
      // Another connection can block it, which the row says instead of throwing.
      const { busy } = db.query('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number }
      if (busy) keepWal('another connection is using it')
    }
  } catch (error) {
    keepWal((error as Error).message)
  } finally {
    db.close()
  }
}
