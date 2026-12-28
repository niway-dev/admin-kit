import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/** The declarations TypeScript would emit for the design system, by file. */
function emitDeclarations(): Map<string, string> {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const config = ts.getParsedCommandLineOfConfigFile(
    fileURLToPath(new URL('../../tsconfig.json', import.meta.url)),
    { noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: `${root}.dts` },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  )!
  const program = ts.createProgram([`${root}index.ts`], config.options)
  const files = new Map<string, string>()
  program.emit(undefined, (name, text) => files.set(name, text))
  return files
}

describe('published declarations', () => {
  it('never mention lucide-react, which consumers need not have', () => {
    const files = emitDeclarations()
    expect([...files.keys()].some((name) => name.endsWith('primitives/icon.d.ts'))).toBe(true)
    const leaks = [...files].filter(([, text]) => text.includes('lucide-react')).map(([n]) => n)
    expect(leaks).toEqual([])
  }, 60_000)
})
