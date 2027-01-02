import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { add } from './add'
import { ADDON_IDS } from './addons'
import { doctor } from './doctor'
import { init } from './init'
import { createIo } from './io'
import { OPS_GROUPS, OPS_VALUE_OPTIONS, redacting, runOps } from './ops/run'
import type { Io } from './types'
import { UP_OPTIONS, runUp, signalled } from './up/command'

export type { Io } from './types'

export const USAGE = `admin-kit

Usage: admin-kit <command> [options]

Commands:
  init                Detect the framework, ORM, Better Auth config or Convex; write admin-kit.json
  add <addon>         Install an add-on (${ADDON_IDS.join(', ')}): plugins, schema, admin route.
                      In a Convex app (also: features): registers the component, prints the wiring
  doctor              Check versions, tables and that the admin endpoints require an admin
  up                  Serve a throwaway admin panel and API on a SQLite file (needs Bun)

Operator commands (they call the admin API of a running app):
  waitlist list [--status <s>] [--search <q>] [--limit <n>] [--offset <n>]
  waitlist stats
  waitlist approve <id...> | reject <id...>
  early-access list [--feature <f>] [--status <s>] [--limit <n>] [--offset <n>]
  early-access stats
  early-access approve <id...> | reject <id...> | revoke <id...>
  features list
  features stats
  features set <key> --mode <on|off|targeted> [--opt-in | --no-opt-in]
  features grants <key> [--limit <n>] [--offset <n>]
  features grant <key> (--user <id> | --email <e>)
  features revoke <key> <userId>

Setup options:
  -y, --yes           Apply every change without asking (diffs are still printed)
  --cwd <dir>         Run in another directory (default: the current one)
  --url <origin>      doctor: probe a running server, e.g. http://localhost:3000
  -h, --help          Show this message

Operator options:
  --url <origin>      The app (or ADMIN_KIT_URL). Required
  --base-path <path>  Where the kit is mounted (or ADMIN_KIT_BASE_PATH). Default:
                      /api/auth (Better Auth); Hono and Convex use /api/admin-kit
  --token <token>     Bearer token (or ADMIN_KIT_TOKEN). Prefer the variable: an
                      argument shows in \`ps\` and in your shell history
  --json              Print one JSON document on stdout; errors are JSON on stderr

Exit codes: 0 ok, 1 API, network or runtime error, 2 usage error.
A decision whose hook failed exits 0: it was applied, and the output says so.

Up options (run it as \`bunx --bun niway-admin-kit up\`; Ctrl+C stops it):
  --db <path>         SQLite file, created if missing, or :memory:.
                      Default: ./admin-kit.sqlite
  --port <n>          Default: 4000
  --host <addr>       Default: 127.0.0.1. Any other address also needs --allow-remote
  --allow-remote      Accept that the token travels over plain HTTP, and requests
                      for other host names (a proxy or \`tailscale serve\` sends
                      one). Without it only 127.0.0.1 and localhost are answered
  --feature <key>     Repeatable. Also mounts early access and feature flags; each
                      key is a labs feature, off by default
  --token <token>     Or ADMIN_KIT_TOKEN. Default: a new random token each run
  --secret <secret>   Or ADMIN_KIT_SECRET. Signs waitlist status links. The default
                      is new each run, so old links stop working after a restart
\`up\` has no user directory: granting a feature to a person answers
USER_LOOKUP_UNAVAILABLE.

Every file change prints a diff and asks first. Without a terminal and
without --yes nothing is written.
`

/** Runs the CLI and returns the process exit code. `overrides` replace the real terminal and process access (tests). */
export async function run(argv: readonly string[], overrides: Partial<Io> = {}): Promise<number> {
  // Operator commands have their own flags, so find the command before parsing them.
  const { positionals: words } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: false,
    options: { ...OPS_VALUE_OPTIONS, ...UP_OPTIONS, cwd: { type: 'string' } },
  })
  const [first] = words
  if (first === 'up') {
    const io = createIo(overrides)
    // An error may quote an argument; the banner on stdout has to show the token.
    const { writeError } = redacting(argv, io)
    return runUp(
      argv,
      USAGE,
      { ...io, writeError },
      {
        isBun: () => 'Bun' in globalThis,
        // The built `dist/up/server.js`, kept out of this bundle.
        load: () => import('./up/server.js'),
        stopped: signalled,
      },
    )
  }
  if (first !== undefined && Object.hasOwn(OPS_GROUPS, first)) {
    return runOps(argv, first, USAGE, createIo(overrides))
  }
  return runSetup(argv, overrides)
}

/** `init`, `add` and `doctor`: they read and edit the app in `--cwd`. */
async function runSetup(argv: readonly string[], overrides: Partial<Io>): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        yes: { type: 'boolean', short: 'y' },
        help: { type: 'boolean', short: 'h' },
        cwd: { type: 'string' },
        url: { type: 'string' },
      },
    })
  } catch (error) {
    const io = createIo(overrides)
    io.writeError(`${(error as Error).message}\n\n${USAGE}`)
    return 2
  }

  const { values, positionals } = parsed
  const [command, ...rest] = positionals
  const io = createIo({
    ...overrides,
    yes: values.yes ?? overrides.yes ?? false,
    cwd: resolve(values.cwd ?? overrides.cwd ?? process.cwd()),
  })

  if (values.help || command === undefined) {
    io.write(USAGE)
    return 0
  }
  try {
    switch (command) {
      case 'init':
        return await init(io)
      case 'add':
        return await add(io, rest[0])
      case 'doctor':
        return await doctor(io, values.url)
      default:
        io.writeError(`Unknown command: ${command}\n\n${USAGE}`)
        return 2
    }
  } catch (error) {
    // An unsafe path or an invalid config: say so and exit, with nothing half-written.
    io.writeError(`admin-kit: ${(error as Error).message}`)
    return 1
  }
}
