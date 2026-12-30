import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'
import { getAddon } from './addons'
import { readIfExists } from './changes'
import { CONFIG_FILE, readConfig } from './config'
import { dependencyNames, readPackageJson } from './detect'
import { callsFunction, hasPluginCall } from './edits'
import { checkSchema, migrationCreatesTable, tableNameCandidates } from './schema'
import type { Io } from './types'

type Status = 'ok' | 'fail' | 'warn' | 'skip'
export type Check = {
  status: Status
  name: string
  detail?: string
  fix?: string
}

const ICON: Record<Status, string> = {
  ok: '✓',
  fail: '✗',
  warn: '!',
  skip: '-',
}

const ok = (name: string, detail?: string): Check => ({
  status: 'ok',
  name,
  ...(detail ? { detail } : {}),
})
const fail = (name: string, detail: string, fix?: string): Check => ({
  status: 'fail',
  name,
  detail,
  ...(fix ? { fix } : {}),
})

/** The installed version of `name`, looking in node_modules from `root` up to the filesystem root. */
function installedManifest(root: string, name: string): Record<string, unknown> | null {
  let dir = root
  for (;;) {
    const file = join(dir, 'node_modules', name, 'package.json')
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      } catch {
        return null
      }
    }
    if (dir === parse(dir).root) return null
    dir = dirname(dir)
  }
}

const triple = (version: string) => /(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1, 4).map(Number)

/** `^x.y.z` against a version. Only the caret form is understood; anything else is not judged. */
function satisfiesCaret(version: string, range: string): boolean | null {
  if (!range.startsWith('^')) return null
  const have = triple(version)
  const want = triple(range)
  if (!have || !want) return null
  if (have[0] !== want[0]) return false
  return have[1]! > want[1]! || (have[1] === want[1] && have[2]! >= want[2]!)
}

/**
 * Why `tokenIdentity` would refuse the variable, if it would. Not trimmed: the
 * server reads it as it is, although the CLI trims what it sends.
 */
function tokenProblem(token: string | undefined): string | null {
  if (!token) return null
  if (token !== token.trim()) return 'has leading or trailing whitespace'
  if (token.length < 32) return 'is shorter than 32 characters'
  return null
}

export async function runChecks(io: Io, url: string | undefined): Promise<Check[]> {
  const checks: Check[] = []
  const config = readConfig(io.cwd)
  if (!config) {
    return [fail(CONFIG_FILE, 'not found or not valid JSON', 'Run `admin-kit init`.')]
  }
  checks.push(ok(CONFIG_FILE, `${config.framework}, ${config.orm}`))
  if (config.addons.length === 0) {
    checks.push({
      status: 'warn',
      name: 'add-ons',
      detail: 'none installed',
      fix: 'Run `admin-kit add waitlist`.',
    })
  }

  // Versions: the package is declared, and the installed Better Auth is one it supports.
  const pkg = readPackageJson(io.cwd)
  const deps = pkg ? dependencyNames(pkg) : new Set<string>()
  if (!deps.has('niway-admin-kit')) {
    checks.push(
      fail('niway-admin-kit', 'not in package.json', 'Add it from npm: bun add niway-admin-kit'),
    )
  } else {
    const kit = installedManifest(io.cwd, 'niway-admin-kit')
    const auth = installedManifest(io.cwd, 'better-auth')
    const range = (kit?.peerDependencies as Record<string, string> | undefined)?.['better-auth']
    if (!kit)
      checks.push({
        status: 'warn',
        name: 'niway-admin-kit',
        detail: 'declared but not installed',
        fix: 'Run your package manager install.',
      })
    else if (!auth) checks.push(fail('better-auth', 'not installed', 'Install Better Auth.'))
    else if (!range)
      checks.push(
        ok(`niway-admin-kit ${String(kit.version)}`, `better-auth ${String(auth.version)}`),
      )
    else {
      const verdict = satisfiesCaret(String(auth.version), range)
      if (verdict === false) {
        checks.push(
          fail(
            'better-auth version',
            `${String(auth.version)} does not satisfy ${range}`,
            `Upgrade better-auth to ${range}.`,
          ),
        )
      } else {
        checks.push(
          ok(
            'versions',
            `niway-admin-kit ${String(kit.version)}, better-auth ${String(auth.version)} (needs ${range})`,
          ),
        )
      }
    }
  }

  const token = tokenProblem(io.env.ADMIN_KIT_TOKEN)
  if (token) {
    checks.push({
      status: 'warn',
      name: 'ADMIN_KIT_TOKEN',
      detail: `${token}; a server configured with it refuses to start, so requests to it fail`,
    })
  }

  const authSource = config.authFile ? readIfExists(io.cwd, config.authFile) : null
  const clientSource = config.authClientFile ? readIfExists(io.cwd, config.authClientFile) : null

  for (const id of config.addons) {
    const addon = getAddon(id)
    if (!addon) {
      checks.push(fail(`add-on ${id}`, 'unknown to this CLI version'))
      continue
    }
    const label = addon.label

    checks.push(
      authSource !== null && hasPluginCall(authSource, 'betterAuth', addon.server.name)
        ? ok(`${label}: server plugin`, config.authFile!)
        : fail(
            `${label}: server plugin`,
            `${addon.server.name}() is not in the plugins of betterAuth(...)`,
            `Run \`admin-kit add ${id}\`.`,
          ),
    )
    checks.push(
      clientSource !== null && hasPluginCall(clientSource, 'createAuthClient', addon.client.name)
        ? ok(`${label}: client plugin`, config.authClientFile!)
        : fail(
            `${label}: client plugin`,
            `${addon.client.name}() is not in the plugins of createAuthClient(...)`,
            `Run \`admin-kit add ${id}\`.`,
          ),
    )

    const schema = checkSchema(io.cwd, addon, config)
    const names = tableNameCandidates(addon, config).join(' / ')
    if (schema.status === 'unchecked') {
      checks.push({
        status: 'skip',
        name: `${label}: tables`,
        detail: schema.reason,
      })
    } else if (schema.status === 'missing-table') {
      checks.push(
        fail(
          `${label}: table`,
          `no table ${names} in ${schema.where.join(', ') || 'any schema file'}`,
          `Generate it: \`admin-kit add ${id}\`. If you renamed the model, set tableNames.${addon.model} in ${CONFIG_FILE}.`,
        ),
      )
    } else if (schema.status === 'missing-columns') {
      checks.push(
        fail(
          `${label}: columns`,
          `${schema.file} lacks ${schema.columns.join(', ')}`,
          'Regenerate the schema with the Better Auth CLI.',
        ),
      )
    } else {
      const migrated = migrationCreatesTable(io.cwd, addon, config)
      checks.push(
        migrated === false
          ? fail(
              `${label}: migration`,
              `the table is in ${schema.file} but no SQL migration creates it`,
              'Create and apply the migration: drizzle-kit generate && drizzle-kit migrate, or prisma migrate dev.',
            )
          : ok(`${label}: table`, schema.file),
      )
    }

    // The admin endpoints answer 401/403 unless the caller is an admin. That
    // depends on the host knowing who is an admin.
    const hasAdminPlugin = authSource !== null && callsFunction(authSource, 'admin')
    const customCheck =
      authSource !== null &&
      (/\b(isAdmin|adminRoles)\s*:/.test(authSource) ||
        /\baccess\s*:\s*\{[^}]*?\bpolicies\b/.test(authSource))
    checks.push(
      hasAdminPlugin || customCheck
        ? ok(
            `${label}: admin role`,
            hasAdminPlugin ? 'Better Auth admin() plugin' : 'custom access / isAdmin / adminRoles',
          )
        : fail(
            `${label}: admin role`,
            'no admin() plugin and no access or isAdmin option, so no user can ever be an admin',
            'Add the Better Auth admin() plugin.',
          ),
    )
    if (url && !/^https?:\/\//i.test(url)) {
      checks.push(
        fail(`${label}: admin endpoint protected`, `--url must be http(s)://..., got ${url}`),
      )
    } else if (url) {
      const target = `${url.replace(/\/$/, '')}/api/auth${addon.adminEndpoint}`
      try {
        const { status } = await io.fetch(target)
        checks.push(
          status === 401 || status === 403
            ? ok(
                `${label}: admin endpoint protected`,
                `${target} answers ${status} without a session`,
              )
            : fail(
                `${label}: admin endpoint protected`,
                `${target} answered ${status} without a session`,
                status === 404
                  ? 'The plugin is not mounted on that server.'
                  : 'Admin endpoints must require the admin role.',
              ),
        )
      } catch (error) {
        checks.push(
          fail(
            `${label}: admin endpoint protected`,
            `cannot reach ${target} (${(error as Error).message})`,
          ),
        )
      }
    }
  }

  if (authSource !== null && config.addons.length > 0) checks.push(...authHardening(authSource))

  if (config.adminRoute) {
    const route = readIfExists(io.cwd, config.adminRoute)
    checks.push(
      route !== null && route.includes('AdminPanel')
        ? ok('admin route', config.adminRoute)
        : fail(
            'admin route',
            `${config.adminRoute} is missing or does not render <AdminPanel />`,
            'Run `admin-kit add waitlist`.',
          ),
    )
  } else if (config.addons.length > 0) {
    checks.push({
      status: 'warn',
      name: 'admin route',
      detail: `${config.framework} has no route template; mount <AdminPanel /> yourself`,
    })
  }
  if (config.addons.length > 0 && !url) {
    checks.push({
      status: 'skip',
      name: 'admin endpoint protected',
      detail: 'pass --url http://localhost:3000 to probe a running server',
    })
  }
  return checks
}

/** `doctor`: prints each check and exits non-zero when any failed. */
export async function doctor(io: Io, url: string | undefined): Promise<number> {
  const checks = await runChecks(io, url)
  for (const check of checks) {
    io.write(`${ICON[check.status]} ${check.name}${check.detail ? `: ${check.detail}` : ''}`)
    if (check.fix && check.status === 'fail') io.write(`    fix: ${check.fix}`)
  }
  const failed = checks.filter((check) => check.status === 'fail').length
  io.write(
    failed === 0 ? '\nAll checks passed.' : `\n${failed} check${failed === 1 ? '' : 's'} failed.`,
  )
  return failed === 0 ? 0 : 1
}

/**
 * Static checks on the Better Auth config that the kit's public endpoints rely
 * on. They read the source text, so an option built elsewhere is not seen; a
 * warning then only means "not found here".
 */
/**
 * Whether `advanced.ipAddress` names an IP source. Only the `ipAddress: { ... }`
 * block counts: the kit's own `policies.ipAllowlist(cidrs, { trustedProxies })`
 * uses the same key and says nothing about Better Auth's limiter.
 */
function ipSourceConfigured(authSource: string): boolean {
  for (const [, block] of authSource.matchAll(/\bipAddress\s*:\s*\{([^}]*)\}/g)) {
    if (/\b(ipAddressHeaders|trustedProxies)\s*:|\bdisableIpTracking\s*:\s*true\b/.test(block!)) {
      return true
    }
  }
  return false
}

function authHardening(authSource: string): Check[] {
  const checks: Check[] = []
  const disabled = ['disableOriginCheck', 'disableCSRFCheck'].filter((name) =>
    new RegExp(`\\b${name}\\s*:\\s*true\\b`).test(authSource),
  )
  checks.push(
    disabled.length > 0
      ? fail(
          'origin and CSRF checks',
          `${disabled.join(' and ')} is true, so another site can post to the kit's endpoints with a user's session`,
          `Remove ${disabled.join(' and ')} from the Better Auth config.`,
        )
      : ok('origin and CSRF checks'),
  )
  checks.push(
    ipSourceConfigured(authSource)
      ? ok('rate-limit IP source', 'advanced.ipAddress is set')
      : {
          status: 'warn',
          name: 'rate-limit IP source',
          detail:
            "no advanced.ipAddress.ipAddressHeaders or trustedProxies, so Better Auth's limiter reads x-forwarded-for, " +
            "which a client can set unless your proxy overwrites it. Set ipAddressHeaders to a header only your edge sets (['cf-connecting-ip'] on Cloudflare) or trustedProxies.",
        },
  )
  return checks
}
