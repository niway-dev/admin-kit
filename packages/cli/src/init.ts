import { review } from './changes'
import { configChange, CONFIG_FILE, readConfig } from './config'
import { detect } from './detect'
import type { Io, KitConfig } from './types'

const describe = (value: string | null) => value ?? 'not found'

/** `init`: detect the app's framework, ORM and Better Auth files, and record them in `admin-kit.json`. */
export async function init(io: Io): Promise<number> {
  const detection = detect(io.cwd)
  if (!detection) {
    io.write('No package.json here. Run admin-kit from the root of your app.\n')
    return 1
  }

  io.write('Detected:')
  io.write(`  framework          ${detection.framework}`)
  io.write(`  orm                ${detection.orm}`)
  io.write(`  Better Auth config ${describe(detection.authFile)}`)
  io.write(`  Better Auth client ${describe(detection.authClientFile)}\n`)
  if (detection.authFile === null) {
    io.write(
      'No file calls betterAuth(...). Set up Better Auth first: https://better-auth.com/docs/installation\n',
    )
  }
  if (detection.framework === 'unknown') {
    io.write(
      'The framework is not TanStack Start, Next.js or Hono: `add` will print manual steps.\n',
    )
  }

  const existing = readConfig(io.cwd)
  const config: KitConfig = {
    ...detection,
    addons: existing?.addons ?? [],
    adminRoute: existing?.adminRoute ?? null,
    ...(existing?.tableNames ? { tableNames: existing.tableNames } : {}),
  }
  const { declined } = await review(io, [configChange(io.cwd, config)])
  if (declined.length > 0) {
    io.write(`Nothing was written. Re-run with --yes to apply without prompts.`)
    return 1
  }
  io.write(`\nNext: admin-kit add waitlist   (settings live in ${CONFIG_FILE})`)
  return 0
}
