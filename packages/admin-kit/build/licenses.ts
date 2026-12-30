import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const NOTICE_FILE = /^(licen[cs]e|copying|notice)/i

type Bundle = Record<string, { type: string; moduleIds?: readonly string[] }>
type Package = NonNullable<ReturnType<typeof packageOf>>

/** The installed package a module belongs to: the nearest manifest that names one. */
function packageOf(moduleId: string) {
  for (let dir = dirname(moduleId); dir.includes('node_modules'); dir = dirname(dir)) {
    const manifest = join(dir, 'package.json')
    if (!existsSync(manifest)) continue
    const { name, version, license } = JSON.parse(readFileSync(manifest, 'utf8'))
    if (name && version) return { dir, name: String(name), version: String(version), license }
  }
  return undefined
}

/** The Apache-2.0 terms from a full licence file, without its appendix, which names an owner. */
function apacheTerms(file: string) {
  const text = readFileSync(file, 'utf8')
  const marker = 'END OF TERMS AND CONDITIONS'
  const end = text.indexOf(marker)
  if (end < 0) throw new Error(`${file} is not the Apache-2.0 licence`)
  return text.slice(0, end + marker.length).trim()
}

const mit = (copyright: string) => `MIT License

${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

/** The packages that publish no licence file, and the text shipped for each. */
const WITHOUT_A_FILE: Record<string, (dir: string, apacheLicense: string) => string[]> = {
  'drizzle-orm': (_dir, apacheLicense) => [
    'By Drizzle Team. Source: https://github.com/drizzle-team/drizzle-orm',
    apacheTerms(apacheLicense),
  ],
  '@stylexjs/stylex': (dir) => [
    // The notice in the header of its own sources.
    mit('Copyright (c) Meta Platforms, Inc. and affiliates.'),
    // Its build inlines styleq, so no bundled module names that package.
    'It includes styleq:',
    readFileSync(join(dir, '..', '..', 'styleq', 'LICENSE'), 'utf8').trim(),
  ],
}

function noticeOf({ dir, name, version, license }: Package, apacheLicense: string) {
  const files = readdirSync(dir)
    .filter((file) => NOTICE_FILE.test(file))
    .sort()
    .map((file) => readFileSync(join(dir, file), 'utf8').trim())
  const texts = files.length > 0 ? files : (WITHOUT_A_FILE[name]?.(dir, apacheLicense) ?? [])
  // Redistributing a package without its notice is the thing to prevent, so a
  // new package that ships none stops the build until someone adds it above.
  if (texts.length === 0) {
    throw new Error(`${name}@${version} is bundled and ships no licence file (${license})`)
  }
  return [`${name} ${version} (${license})`, ...texts].join('\n\n')
}

/**
 * Writes the licences of every third-party package that ended up in the output,
 * read from the bundled modules, so the list cannot drift from the bundle.
 * Builds that share the returned plugin write one combined file.
 * `apacheLicense` is a full Apache-2.0 licence file, for packages that ship none.
 */
export function licensesPlugin(file: string, apacheLicense: string) {
  const notices = new Map<string, string>()
  return {
    name: 'admin-kit:licenses',
    writeBundle(_options: unknown, bundle: Bundle) {
      for (const output of Object.values(bundle)) {
        for (const moduleId of output.moduleIds ?? []) {
          const found = packageOf(moduleId)
          if (found) notices.set(`${found.name}@${found.version}`, noticeOf(found, apacheLicense))
        }
      }
      const entries = [...notices].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text)
      writeFileSync(
        file,
        `This folder redistributes code from the packages below, under their licences.\n\n${entries.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`,
      )
    },
  }
}
