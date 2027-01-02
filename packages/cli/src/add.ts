import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import {
  ADDON_IDS,
  CONVEX_ADDON_IDS,
  CONVEX_BASE_PATH,
  getAddon,
  getConvexAddon,
  type Addon,
  type ConvexAddon,
} from './addons'
import { readIfExists, review, type FileChange } from './changes'
import { configChange, CONFIG_FILE, readConfig } from './config'
import { addPlugin, useComponent, type ImportSpec } from './edits'
import {
  convexConfigCandidates,
  dependencyNames,
  installedVersion,
  readPackageJson,
} from './detect'
import { checkSchema, drizzleSchemaDir, hostDeclaresAuthTables } from './schema'
import {
  adminClientFile,
  adminRouteFile,
  CONVEX_COMPONENT,
  convexConfigSource,
  convexHttpSnippet,
  convexIdentitySnippet,
  convexPanelSnippet,
  waitlistExampleFile,
  type Scaffold,
} from './templates'
import type { ConvexProject, Io, KitConfig } from './types'

/** The command that runs a package binary without installing it, picked from the lockfile. */
export function packageRunner(root: string): string[] {
  if (existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))) return ['bunx']
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return ['pnpm', 'dlx']
  if (existsSync(join(root, 'yarn.lock'))) return ['yarn', 'dlx']
  return ['npx', '--yes']
}

/** The command that installs the Convex packages the app does not declare yet, or null. */
export function convexInstallCommand(root: string): string | null {
  const deps = dependencyNames(readPackageJson(root) ?? {})
  const missing = ['niway-admin-kit', 'niway-admin-kit-convex'].filter((name) => !deps.has(name))
  if (missing.length === 0) return null
  const [runner] = packageRunner(root)
  const install = { bunx: 'bun add', pnpm: 'pnpm add', yarn: 'yarn add', npx: 'npm install' }
  return `${install[runner as keyof typeof install]} ${missing.join(' ')}`
}

/**
 * The Better Auth CLI package to run. It is pinned to the Better Auth version
 * the app has installed (the two are released together), so a newer, unreviewed
 * `auth` release is never executed by surprise; `latest` only when Better Auth
 * is not installed yet.
 */
export function authCliPackage(root: string): string {
  const version = installedVersion(root, 'better-auth')
  return version && /^\d+\.\d+\.\d+$/.test(version) ? `auth@${version}` : 'auth@latest'
}

/** A step the CLI could not do safely: what to change, by hand, and where. */
function manual(io: Io, file: string | null, title: string, snippet: string) {
  io.write(`\nManual step: ${title}${file ? ` in ${file}` : ''}\n`)
  io.write(snippet.replace(/^/gm, '  '))
}

function importLine(spec: ImportSpec) {
  return `import { ${spec.name} } from '${spec.from}'`
}

type Pending = { changes: FileChange[]; manualSteps: number }

/** Plans the edit of the Better Auth server or client file; prints manual steps when it cannot. */
function planPluginEdit(
  io: Io,
  pending: Pending,
  file: string | null,
  factory: 'betterAuth' | 'createAuthClient',
  plugin: ImportSpec,
): boolean {
  const what = factory === 'betterAuth' ? 'server plugin' : 'client plugin'
  const snippet = `${importLine(plugin)}\n\n${factory}({\n  plugins: [..., ${plugin.name}()],\n})`
  if (file === null) {
    pending.manualSteps++
    manual(io, null, `add the ${what} to your ${factory} config`, snippet)
    return false
  }
  const before = readIfExists(io.cwd, file)
  if (before === null) {
    pending.manualSteps++
    manual(io, file, `add the ${what}`, snippet)
    return false
  }
  const edit = addPlugin(before, factory, plugin)
  if (!edit.ok) {
    pending.manualSteps++
    io.write(`Could not edit ${file}: ${edit.reason}.`)
    manual(io, file, `add the ${what}`, snippet)
    return false
  }
  if (edit.changed) pending.changes.push({ file, before, after: edit.code })
  else io.write(`${file} already has ${plugin.name}().`)
  return true
}

function planScaffold(io: Io, pending: Pending, scaffold: Scaffold | null, label: string) {
  if (!scaffold) return
  const before = readIfExists(io.cwd, scaffold.file)
  if (before === null)
    pending.changes.push({
      file: scaffold.file,
      before,
      after: scaffold.content,
    })
  else if (before !== scaffold.content)
    io.write(`${scaffold.file} exists, so the ${label} was left alone.`)
}

/**
 * Generates the add-on's schema with the Better Auth CLI into a temporary
 * file, then shows it as a diff against the host's schema before writing.
 */
async function migrate(io: Io, config: KitConfig, addon: Addon): Promise<boolean> {
  const authFile = config.authFile
  if (authFile === null) return true
  const runner = packageRunner(io.cwd)
  const authCli = authCliPackage(io.cwd)
  const base = [...runner.slice(1), authCli]
  const run = (args: string[]) => io.exec(runner[0]!, [...base, ...args], io.cwd)
  const followUp = {
    drizzle: 'Then create and apply the SQL migration: drizzle-kit generate && drizzle-kit migrate',
    prisma: 'Then create and apply the SQL migration: prisma migrate dev',
    kysely: '',
    unknown: '',
  }[config.orm]

  if (config.orm === 'kysely') {
    const command = `${runner.join(' ')} ${authCli} migrate --config ${authFile} -y`
    io.write(`\nKysely has no schema file: the Better Auth CLI applies the tables to the database.`)
    if (!(io.yes || (await io.confirm(`Run \`${command}\`?`)))) {
      io.write(`Skipped. Run it yourself when ready: ${command}`)
      return false
    }
    const result = await run(['migrate', '--config', authFile, '-y'])
    if (result.code !== 0) io.write(result.output)
    return result.code === 0
  }

  if (config.orm !== 'drizzle' && config.orm !== 'prisma') {
    manual(
      io,
      null,
      `create the ${addon.label} tables`,
      `Run the Better Auth CLI for your ORM: ${runner.join(' ')} ${authCli} generate --config ${authFile}`,
    )
    return true
  }

  const declared = checkSchema(io.cwd, addon, config)
  if (declared.status === 'ok') {
    io.write(
      `\nYour schema already declares ${addon.model} (${declared.file}); skipped the schema generation.`,
    )
    if (followUp) io.write(followUp)
    return true
  }

  const target =
    config.orm === 'drizzle'
      ? posix.join(drizzleSchemaDir(io.cwd, config.srcDir), 'auth-schema.ts')
      : 'prisma/schema.prisma'
  const existing = readIfExists(io.cwd, target)
  const dir = mkdtempSync(join(tmpdir(), 'admin-kit-'))
  const output = join(dir, config.orm === 'prisma' ? 'schema.prisma' : 'auth-schema.ts')
  try {
    // Prisma merges into the file it is pointed at, so it starts from the host's schema.
    if (config.orm === 'prisma' && existing !== null) writeFileSync(output, existing)
    // The Better Auth CLI is downloaded from the registry and loads the app's
    // auth config (the app's code) with the app's environment: ask first.
    const command = `${runner.join(' ')} ${authCli} generate --config ${authFile}`
    if (!(io.yes || (await io.confirm(`Run \`${command}\` to generate the schema?`)))) {
      io.write(`Skipped. Run it yourself when ready: ${command}`)
      return false
    }
    io.write(`\nGenerating the schema with the Better Auth CLI...`)
    const result = await run(['generate', '--config', authFile, '--output', output, '-y'])
    if (result.code !== 0 || !existsSync(output)) {
      io.write(result.output)
      io.write(
        `The Better Auth CLI failed. Run it yourself: ${runner.join(' ')} ${authCli} generate --config ${authFile}`,
      )
      return false
    }
    const generated = readFileSync(output, 'utf8')
    if (config.orm === 'drizzle' && existing === null && hostDeclaresAuthTables(io.cwd)) {
      // The host keeps the Better Auth tables in its own schema, so a second
      // file declaring `user` and `session` would clash. Hand over only the model.
      const block = new RegExp(`export const ${addon.model} = [\\s\\S]*?\\n\\}?\\);`).exec(
        generated,
      )?.[0]
      manual(io, null, `add the ${addon.label} table to your Drizzle schema`, block ?? generated)
      io.write(followUp)
      return true
    }
    const { declined } = await review(io, [{ file: target, before: existing, after: generated }])
    if (declined.length > 0) return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  if (config.orm === 'drizzle') {
    io.write(`Make sure drizzle.config.ts "schema" includes ${target}.`)
  }
  io.write(followUp)
  return true
}

/** Prints code for the app's own files, which the CLI does not write. */
function printFile(io: Io, title: string, code: string) {
  io.write(`\n${title}\n`)
  io.write(code.replace(/^(?=.)/gm, '  ').trimEnd())
}

/**
 * `add <addon>` in a Convex app: registers the component in `convex.config.ts`
 * and prints the wiring of the routes and the panel. There is no SQL schema to
 * generate or migrate: the tables belong to the component.
 */
async function addConvex(
  io: Io,
  config: KitConfig & { convex: ConvexProject },
  addon: ConvexAddon,
): Promise<number> {
  const { dir } = config.convex
  const candidates = convexConfigCandidates(dir)
  const file =
    config.convex.configFile ??
    candidates.find((candidate) => readIfExists(io.cwd, candidate) !== null) ??
    candidates[0]!
  const before = readIfExists(io.cwd, file)
  const changes: FileChange[] = []
  if (before === null) changes.push({ file, before, after: convexConfigSource })
  else {
    const edit = useComponent(before, CONVEX_COMPONENT)
    if (!edit.ok) {
      io.write(`Could not edit ${file}: ${edit.reason}.`)
      manual(
        io,
        file,
        'register the component',
        `import ${CONVEX_COMPONENT.name} from '${CONVEX_COMPONENT.from}'\n\napp.use(${CONVEX_COMPONENT.name})`,
      )
    } else if (edit.changed) changes.push({ file, before, after: edit.code })
    else io.write(`${file} already registers ${CONVEX_COMPONENT.name}.`)
  }

  const addons = [...new Set([...config.addons, addon.id])]
  changes.push(
    configChange(io.cwd, { ...config, addons, convex: { ...config.convex, configFile: file } }),
  )
  const { declined } = await review(io, changes)
  if (declined.length > 0) {
    io.write(
      `\nNot written: ${declined.join(', ')}. ${addon.label} is not fully installed until they are.`,
    )
    return 1
  }

  const installed = addons.map(getConvexAddon).filter((entry) => entry !== undefined)
  const install = convexInstallCommand(io.cwd)
  if (install) io.write(`\nInstall the packages: ${install}`)
  printFile(io, `${dir}/identity.ts (skip it if you already have one):`, convexIdentitySnippet)
  printFile(
    io,
    `${dir}/http.ts (keep your own routes on the same router):`,
    convexHttpSnippet(installed),
  )
  printFile(io, 'The admin panel, on a route of your app:', convexPanelSnippet)
  io.write(`\nSet the secrets on the deployment (32 random characters or more each):
  npx convex env set ADMIN_KIT_SECRET <secret>
  npx convex env set ADMIN_KIT_TOKEN <token>   # only for the operator CLI

The operator commands then reach the deployment with:
  ADMIN_KIT_URL=https://<deployment>.convex.site ADMIN_KIT_BASE_PATH=${CONVEX_BASE_PATH} ADMIN_KIT_TOKEN=<token>

Then check the setup: admin-kit doctor`)
  return 0
}

/** `add <addon>`: server and client plugin, schema, admin route and an example form. */
export async function add(io: Io, addonId: string | undefined): Promise<number> {
  const addon = getAddon(addonId)
  const convexAddon = getConvexAddon(addonId)
  const usage = (ids: string[]) => {
    io.writeError(`Usage: admin-kit add <${ids.join(' | ')}>`)
    return 2
  }
  const config = readConfig(io.cwd)
  if (!addon && !convexAddon) return usage(config?.convex ? CONVEX_ADDON_IDS : ADDON_IDS)
  if (!config) {
    io.write(`No ${CONFIG_FILE} here. Run \`admin-kit init\` first.`)
    return 1
  }
  if (config.convex) {
    if (!convexAddon) return usage(CONVEX_ADDON_IDS)
    return addConvex(io, { ...config, convex: config.convex }, convexAddon)
  }
  if (!addon) return usage(ADDON_IDS)

  const pending: Pending = { changes: [], manualSteps: 0 }
  const serverReady = planPluginEdit(io, pending, config.authFile, 'betterAuth', addon.server)
  planPluginEdit(io, pending, config.authClientFile, 'createAuthClient', addon.client)

  const client = adminClientFile(config.srcDir)
  const route = adminRouteFile(config.framework, config.srcDir, client.file)
  const example =
    addon.id === 'waitlist'
      ? waitlistExampleFile(config.framework, config.srcDir, client.file)
      : null
  planScaffold(io, pending, client, 'admin client')
  planScaffold(io, pending, route, 'admin route')
  planScaffold(io, pending, example, 'example form')
  if (route === null) {
    pending.manualSteps++
    manual(
      io,
      null,
      `mount the admin panel (${config.framework} has no route template)`,
      `import { AdminPanel } from 'niway-admin-kit/admin'\nimport 'niway-admin-kit/admin.css'\n\n<AdminPanel client={adminClient} />`,
    )
  }

  const next: KitConfig = {
    ...config,
    addons: [...new Set([...config.addons, addon.id])],
    adminRoute: route?.file ?? config.adminRoute,
  }
  pending.changes.push(configChange(io.cwd, next))

  const { declined } = await review(io, pending.changes)
  if (declined.length > 0) {
    io.write(
      `\nNot written: ${declined.join(', ')}. ${addon.label} is not fully installed until they are.`,
    )
    return 1
  }

  // The schema comes from the Better Auth config, so it only has the add-on's
  // tables once the server plugin is in that file.
  let migrated = true
  if (serverReady) migrated = await migrate(io, next, addon)
  else
    io.write(
      `\nAfter you add the server plugin, generate the schema: ${packageRunner(io.cwd).join(' ')} auth@latest generate`,
    )
  if (addon.usage) io.write(`\nUse it in a component:\n\n${addon.usage.replace(/^/gm, '  ')}`)
  io.write(`\nThen check the setup: admin-kit doctor`)
  return migrated ? 0 : 1
}
