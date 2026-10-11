export const USAGE = `admin-kit

Usage: admin-kit <command>

Commands (init, add and doctor land in NIW2-250):
  --help    Show this message
`

/** Runs the CLI and returns the process exit code. */
export function run(argv: readonly string[], write: (text: string) => void = console.log): number {
  const [command] = argv
  if (command === undefined || command === '--help' || command === '-h') {
    write(USAGE)
    return 0
  }
  write(`Unknown command: ${command}\n\n${USAGE}`)
  return 1
}
