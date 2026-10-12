import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

// Every path the CLI reads or writes comes from `admin-kit.json` (which a
// teammate, a template or a pull request can edit) or from a scan of the
// project. None of it is trusted: a path is a relative, plain path inside the
// project, and the real location on disk (after symlinks) stays inside too.

/**
 * True for a plain relative path: no `..`, not absolute, no leading `-` (it
 * would read as a flag when passed to another program), and none of the
 * characters that could end a string literal in the code the CLI generates.
 */
export function isSafeRelativePath(file: unknown): file is string {
  if (typeof file !== 'string' || file === '') return false
  if (isAbsolute(file) || /^[a-zA-Z]:/.test(file) || file.startsWith('-')) return false
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f'"`\\]/.test(file)) return false
  return !file.split('/').some((segment) => segment === '..')
}

/** Like {@link isSafeRelativePath}, and `''` (the project root) is allowed. */
export const isSafeDir = (dir: unknown): dir is string => dir === '' || isSafeRelativePath(dir)

function insideOrEqual(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * The absolute path of `file` under `root`, or an error when it is not safe or
 * when a symlink on the way (in the file itself or in a parent directory,
 * existing or not yet created) leads outside the project.
 */
export function resolveInside(root: string, file: string): string {
  if (!isSafeRelativePath(file)) {
    throw new Error(
      `Refusing to use "${file}": it must be a plain relative path inside the project.`,
    )
  }
  const target = resolve(root, file)
  const realRoot = realpathSync(root)
  // The nearest ancestor that exists decides where the path really lands. A
  // dangling symlink is refused: writing through it would create its target.
  let probe = target
  while (!existsSync(probe) && !isDanglingLink(probe)) probe = dirname(probe)
  if (isDanglingLink(probe) || !insideOrEqual(realRoot, realpathSync(probe))) {
    throw new Error(`Refusing to touch "${file}": it resolves outside the project (symlink).`)
  }
  return target
}

function isDanglingLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink() && !existsSync(path)
  } catch {
    return false
  }
}
