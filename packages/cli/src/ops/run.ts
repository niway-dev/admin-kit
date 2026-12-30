// The operator commands: parse one command line, call the host's admin API and
// print the answer. They write no files and never touch the database, so the
// host-editing contract of `init`, `add` and `doctor` does not apply here.

import { parseArgs } from 'node:util'
import type { Io } from '../types'
import type { Flags, OpsGroup } from './command'
import { connect, type ConnectionFlags } from './connection'
import { earlyAccessCommands } from './early-access'
import { featuresCommands } from './features'
import { ApiFailure, UsageError, formatError } from './output'
import { waitlistCommands } from './waitlist'

export const OPS_GROUPS: Readonly<Record<string, OpsGroup>> = {
  waitlist: waitlistCommands,
  'early-access': earlyAccessCommands,
  features: featuresCommands,
}

const COMMON_OPTIONS = {
  url: { type: 'string' },
  'base-path': { type: 'string' },
  token: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const

/** Every option that takes a value, so a lenient parse does not read a value as a command. */
export const OPS_VALUE_OPTIONS: Record<string, { type: 'string' }> = Object.fromEntries(
  [
    ...Object.entries(COMMON_OPTIONS),
    ...Object.values(OPS_GROUPS).flatMap((group) =>
      Object.values(group).flatMap((command) => Object.entries(command.options ?? {})),
    ),
  ]
    .filter(([, option]) => option.type === 'string')
    .map(([name]) => [name, { type: 'string' }]),
)

const SECRET_FLAGS = ['--token', '--secret']

/** Removes the token and the secret from everything printed, whatever quoted them. */
export function redacting(argv: readonly string[], io: Io): Io {
  const passed = argv.flatMap((arg, index) =>
    SECRET_FLAGS.flatMap((flag) => {
      if (arg === flag) return argv.slice(index + 1, index + 2)
      return arg.startsWith(`${flag}=`) ? [arg.slice(flag.length + 1)] : []
    }),
  )
  const secrets = [...passed, io.env.ADMIN_KIT_TOKEN ?? '', io.env.ADMIN_KIT_SECRET ?? '']
    .map((value) => value.trim())
    // Shorter than any accepted token, and short enough to match ordinary words.
    .filter((value) => value.length >= 8)
    // JSON output escapes `"` and `\`. The escaped form goes first: the raw one
    // can be part of it.
    .flatMap((value) => [JSON.stringify(value).slice(1, -1), value])
  const redact = (line: string) =>
    secrets.reduce((out, secret) => out.replaceAll(secret, '[redacted]'), line)
  return {
    ...io,
    write: (line) => io.write(redact(line)),
    writeError: (line) => io.writeError(redact(line)),
  }
}

/** Runs `admin-kit <group> ...`; 0 ok, 1 API, network or runtime error, 2 usage error. */
export async function runOps(
  argv: readonly string[],
  groupName: string,
  usage: string,
  rawIo: Io,
): Promise<number> {
  const io = redacting(argv, rawIo)
  // Known before parsing, so a usage error is already in the asked format.
  // After `--`, `--json` is an argument, not the flag.
  const end = argv.indexOf('--')
  const json = argv.slice(0, end === -1 ? argv.length : end).includes('--json')
  const group = OPS_GROUPS[groupName]!
  const names = Object.keys(group).join(', ')
  try {
    const lenient = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: false,
      options: { ...COMMON_OPTIONS, ...OPS_VALUE_OPTIONS },
    })
    if (lenient.values.help) {
      io.write(usage)
      return 0
    }
    const name = lenient.positionals[1]
    if (name === undefined) throw new UsageError(`${groupName} needs a subcommand: ${names}`)
    const command = Object.hasOwn(group, name) ? group[name] : undefined
    if (!command) {
      throw new UsageError(`unknown command: ${groupName} ${name}. Try: ${names}`)
    }

    let parsed
    try {
      parsed = parseArgs({
        args: [...argv],
        allowPositionals: true,
        options: { ...COMMON_OPTIONS, ...command.options },
      })
    } catch (error) {
      throw new UsageError((error as Error).message)
    }
    const args = parsed.positionals.slice(2)
    const [min, max] = command.arity
    if (args.length < min || args.length > max) {
      const form = ['admin-kit', groupName, name, command.args].filter(Boolean).join(' ')
      throw new UsageError(`wrong number of arguments. Usage: ${form}`)
    }

    const call = command.prepare(args, parsed.values as Flags)
    const outcome = await call(connect(parsed.values as ConnectionFlags, io, { warn: !json }))
    if (json) {
      if (outcome.data !== null) io.write(JSON.stringify(outcome.data))
    } else if (outcome.lines.length > 0) {
      io.write(outcome.lines.join('\n'))
    }
    if (!outcome.error) return 0
    io.writeError(formatError(outcome.error, json))
    return 1
  } catch (error) {
    if (error instanceof UsageError) {
      const usageError = { code: 'USAGE', message: error.message, status: 0 }
      io.writeError(
        json
          ? formatError(usageError, true)
          : `admin-kit: ${error.message}\nRun \`admin-kit --help\` for the options.`,
      )
      return 2
    }
    const failure =
      error instanceof ApiFailure
        ? error.error
        : { code: 'RUNTIME_ERROR', message: (error as Error).message, status: 0 }
    io.writeError(formatError(failure, json))
    return 1
  }
}
