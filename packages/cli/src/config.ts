import { readIfExists, type FileChange } from './changes'
import type { KitConfig } from './types'

export const CONFIG_FILE = 'admin-kit.json'

export function readConfig(root: string): KitConfig | null {
  const raw = readIfExists(root, CONFIG_FILE)
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<KitConfig>
    if (typeof parsed !== 'object' || parsed === null) return null
    return {
      framework: parsed.framework ?? 'unknown',
      orm: parsed.orm ?? 'unknown',
      authFile: parsed.authFile ?? null,
      authClientFile: parsed.authClientFile ?? null,
      srcDir: parsed.srcDir ?? '',
      addons: Array.isArray(parsed.addons) ? parsed.addons : [],
      adminRoute: parsed.adminRoute ?? null,
      ...(parsed.tableNames ? { tableNames: parsed.tableNames } : {}),
    }
  } catch {
    return null
  }
}

export function configChange(root: string, config: KitConfig): FileChange {
  return {
    file: CONFIG_FILE,
    before: readIfExists(root, CONFIG_FILE),
    after: `${JSON.stringify(config, null, 2)}\n`,
  }
}
