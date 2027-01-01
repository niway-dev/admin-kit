export type Framework = 'tanstack-start' | 'next' | 'hono' | 'unknown'
export type Orm = 'drizzle' | 'prisma' | 'kysely' | 'unknown'

/** Where a Convex app keeps what the CLI reads and edits. Paths are relative to the app root. */
export type ConvexProject = {
  /** The functions directory: `convex`, or `functions` in `convex.json`. */
  dir: string
  /** `<dir>/convex.config.ts` (or `.js`), where components are registered. */
  configFile: string | null
  /** `<dir>/http.ts` (or `.js`), where the routes are mounted. */
  httpFile: string | null
}

/** What `init` finds out about the app. Paths are relative to the app root. */
export type Detection = {
  framework: Framework
  orm: Orm
  /** The file that calls `betterAuth(...)`. */
  authFile: string | null
  /** The file that calls `createAuthClient(...)`. */
  authClientFile: string | null
  /** Where the app's source lives: `src`, `app` or `` (the root). */
  srcDir: string
  /**
   * Set when the kit installs as the Convex component. Absent otherwise, and in
   * `admin-kit.json` files written before it existed.
   */
  convex?: ConvexProject
}

/** `admin-kit.json`, written by `init` and read by `add` and `doctor`. */
export type KitConfig = Detection & {
  /** The add-ons installed so far. */
  addons: string[]
  /** Where `add` put the admin panel route; null when the framework has none. */
  adminRoute: string | null
  /**
   * Table or model names, when the host renamed them through the add-on's
   * `schema` option. Keyed by the add-on's model (`waitlistEntry`).
   */
  tableNames?: Record<string, string>
}

export type ExecResult = { code: number; output: string }

/** Everything the commands need from the outside world, so tests can replace it. */
export type Io = {
  /** The app root. */
  cwd: string
  /** `--yes`: apply every change without asking. Diffs are still printed. */
  yes: boolean
  write(text: string): void
  /** Errors of the operator commands and usage errors go here (stderr), so stdout stays parseable. */
  writeError(text: string): void
  /** Environment variables the operator commands read (`ADMIN_KIT_*`). */
  env: Readonly<Record<string, string | undefined>>
  /** The HTTP transport of the operator commands. */
  apiFetch(url: string, init?: RequestInit): Promise<Response>
  /** Asks a yes/no question. Without a terminal it answers no. */
  confirm(question: string): Promise<boolean>
  exec(command: string, args: string[], cwd: string): Promise<ExecResult>
  fetch(url: string): Promise<{ status: number }>
}
