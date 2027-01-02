import { readIfExists, type FileChange } from './changes'
import { isSafeDir, isSafeRelativePath } from './paths'
import type { ConvexProject, KitConfig } from './types'

export const CONFIG_FILE = 'admin-kit.json'

/**
 * Reads `admin-kit.json`; null when it is missing or not JSON. The file is not
 * trusted: a path that is not a plain relative path inside the project, or a
 * table name that is not an identifier, throws instead of being used.
 */
export function readConfig(root: string): KitConfig | null {
  const raw = readIfExists(root, CONFIG_FILE)
  if (raw === null) return null
  let parsed: Partial<KitConfig>
  try {
    parsed = JSON.parse(raw) as Partial<KitConfig>
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null

  const optionalPath = (name: string, value: unknown): string | null => {
    if (value === undefined || value === null) return null
    if (!isSafeRelativePath(value)) {
      throw new Error(`${CONFIG_FILE}: "${name}" must be a relative path inside the project.`)
    }
    return value
  }
  const srcDir = parsed.srcDir ?? ''
  if (!isSafeDir(srcDir)) {
    throw new Error(`${CONFIG_FILE}: "srcDir" must be a relative path inside the project.`)
  }
  const tableNames: Record<string, string> = {}
  for (const [model, name] of Object.entries(parsed.tableNames ?? {})) {
    if (typeof name !== 'string' || !/^\w+$/.test(name)) {
      throw new Error(`${CONFIG_FILE}: "tableNames.${model}" must be a plain table name.`)
    }
    tableNames[model] = name
  }
  let convex: ConvexProject | undefined
  if (typeof parsed.convex === 'object' && parsed.convex !== null) {
    const dir = optionalPath('convex.dir', parsed.convex.dir) ?? 'convex'
    convex = {
      dir,
      configFile: optionalPath('convex.configFile', parsed.convex.configFile),
      httpFile: optionalPath('convex.httpFile', parsed.convex.httpFile),
    }
  }
  return {
    framework: parsed.framework ?? 'unknown',
    orm: parsed.orm ?? 'unknown',
    authFile: optionalPath('authFile', parsed.authFile),
    authClientFile: optionalPath('authClientFile', parsed.authClientFile),
    srcDir,
    addons: Array.isArray(parsed.addons)
      ? parsed.addons.filter((id): id is string => typeof id === 'string')
      : [],
    adminRoute: optionalPath('adminRoute', parsed.adminRoute),
    ...(Object.keys(tableNames).length > 0 ? { tableNames } : {}),
    ...(convex ? { convex } : {}),
  }
}

export function configChange(root: string, config: KitConfig): FileChange {
  return {
    file: CONFIG_FILE,
    before: readIfExists(root, CONFIG_FILE),
    after: `${JSON.stringify(config, null, 2)}\n`,
  }
}
