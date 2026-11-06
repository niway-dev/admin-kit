import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { resolveInside } from './paths'
import type { Io } from './types'

/** A file the CLI wants to create (`before` is null) or change. */
export type FileChange = { file: string; before: string | null; after: string }

export function readIfExists(root: string, file: string): string | null {
  // An unsafe path throws; only a file that is not there is `null`.
  const path = resolveInside(root, file)
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

export function diffOf(change: FileChange): string {
  const created = change.before === null
  return createTwoFilesPatch(
    created ? '/dev/null' : `a/${change.file}`,
    `b/${change.file}`,
    change.before ?? '',
    change.after,
    undefined,
    undefined,
    { context: 3 },
  )
}

export type ReviewResult = { written: string[]; declined: string[] }

/**
 * The only way the CLI writes a file. Every change prints its diff first; the
 * file is written after the user confirms, or straight away with `--yes`.
 * Without a terminal and without `--yes` the answer is no, so a script that
 * forgot `--yes` writes nothing.
 */
export async function review(io: Io, changes: FileChange[]): Promise<ReviewResult> {
  const result: ReviewResult = { written: [], declined: [] }
  for (const change of changes) {
    if (change.before === change.after) continue
    io.write(diffOf(change))
    const approved = io.yes || (await io.confirm(`Write ${change.file}?`))
    if (!approved) {
      result.declined.push(change.file)
      continue
    }
    const target = resolveInside(io.cwd, change.file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, change.after)
    result.written.push(change.file)
  }
  return result
}
