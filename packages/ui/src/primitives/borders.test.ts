import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const dir = fileURLToPath(new URL('.', import.meta.url))

/** Style objects that turn on all four borders without saying how wide all four are. */
function unsizedBorders(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(dir + file, 'utf8'), ts.ScriptTarget.Latest)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const names = node.properties.map((p) => p.name?.getText(source))
      if (names.includes('borderStyle') && !names.includes('borderWidth')) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
        found.push(`${file}:${line + 1}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('borders', () => {
  // A side with a style and no width gets the browser's 3px default, which only a
  // host with a CSS reset hides.
  it('never set `borderStyle` without `borderWidth`', () => {
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
    expect(files).toContain('shell.tsx')
    expect(files.flatMap(unsizedBorders)).toEqual([])
  })
})
