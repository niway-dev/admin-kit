import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { add } from './add'
import { ADDON_IDS } from './addons'
import { doctor } from './doctor'
import { init } from './init'
import { createIo } from './io'
import type { Io } from './types'

export type { Io } from './types'

export const USAGE = `admin-kit

Usage: admin-kit <command> [options]

Commands:
  init                Detect the framework, ORM and Better Auth config; write admin-kit.json
  add <addon>         Install an add-on (${ADDON_IDS.join(', ')}): plugins, schema, admin route
  doctor              Check versions, tables and that the admin endpoints require an admin

Options:
  -y, --yes           Apply every change without asking (diffs are still printed)
  --cwd <dir>         Run in another directory (default: the current one)
  --url <origin>      doctor: probe a running server, e.g. http://localhost:3000
  -h, --help          Show this message

Every file change prints a diff and asks first. Without a terminal and
without --yes nothing is written.
`

/** Runs the CLI and returns the process exit code. `overrides` replace the real terminal and process access (tests). */
export async function run(argv: readonly string[], overrides: Partial<Io> = {}): Promise<number> {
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
    io.write(`${(error as Error).message}\n\n${USAGE}`)
    return 1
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
        io.write(`Unknown command: ${command}\n\n${USAGE}`)
        return 1
    }
  } catch (error) {
    // An unsafe path or an invalid config: say so and exit, with nothing half-written.
    io.write(`admin-kit: ${(error as Error).message}`)
    return 1
  }
}
