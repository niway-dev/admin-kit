import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// The release pipeline is only as safe as these invariants. A red test here
// is cheaper than a tag that publishes unverified or an action that moved.

const DIR = '.github/workflows'

interface Job {
  needs?: string | string[]
  environment?: unknown
  permissions?: Record<string, string>
  steps?: { uses?: string; run?: string }[]
}
interface Workflow {
  on?: { push?: { tags?: string[] } }
  jobs?: Record<string, Job>
}

const files = readdirSync(DIR).filter((f) => f.endsWith('.yml'))
const workflows = new Map(
  files.map((f) => [f, parse(readFileSync(join(DIR, f), 'utf8')) as Workflow]),
)

describe('workflows', () => {
  it('finds the workflows', () => {
    expect(files).toEqual(expect.arrayContaining(['release.yml', 'validate.yml']))
  })

  it('pins every third-party action by full commit SHA with a version comment', () => {
    const offenders: string[] = []
    for (const file of files) {
      for (const line of readFileSync(join(DIR, file), 'utf8').split('\n')) {
        const match = /^\s*-?\s*uses:\s*(\S+)(.*)$/.exec(line)
        if (!match || match[1]?.startsWith('./')) continue
        const ok = /@[0-9a-f]{40}$/.test(match[1] ?? '') && /#\s*v\d/.test(match[2] ?? '')
        if (!ok) offenders.push(`${file}: ${line.trim()}`)
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('never grants write permissions at workflow level', () => {
    for (const file of files) {
      const top = parse(readFileSync(join(DIR, file), 'utf8')).permissions ?? {}
      const writes = Object.entries(top).filter(([, v]) => v === 'write')
      expect(writes, `${file} grants ${JSON.stringify(writes)} to every job`).toEqual([])
    }
  })

  it('never publishes to GitHub Packages', () => {
    for (const file of files) {
      expect(readFileSync(join(DIR, file), 'utf8')).not.toMatch(/npm\.pkg\.github\.com/)
    }
  })
})

describe('release.yml', () => {
  const release = workflows.get('release.yml')
  const jobs = release?.jobs ?? {}
  const publishers = Object.entries(jobs).filter(
    ([, job]) => job.permissions?.['id-token'] === 'write',
  )

  it('publishes only from a v* tag push', () => {
    expect(release?.on?.push?.tags).toEqual(['v*'])
  })

  it('has exactly one job holding id-token: write', () => {
    expect(publishers).toHaveLength(1)
  })

  it('publishes to public npm with provenance, from the verified tarball', () => {
    const text = readFileSync(join(DIR, 'release.yml'), 'utf8')
    expect(text).toMatch(/registry\.npmjs\.org/)
    expect(text).toMatch(/npm publish tarball\/\*\.tgz --provenance --access public/)
    expect(text).toMatch(/bun pm pack/)
  })

  it('gates the publishing job behind an environment', () => {
    expect(publishers[0]?.[1].environment).toBeTruthy()
  })

  it('makes the publishing job wait for a verify job', () => {
    const [, publish] = publishers[0] ?? []
    const needs = [publish?.needs ?? []].flat()
    expect(needs.length).toBeGreaterThan(0)
    for (const name of needs) {
      const runs = JSON.stringify(jobs[name]?.steps ?? [])
      expect(runs).toContain('bun run verify')
    }
  })

  it('keeps id-token: write away from the job that installs dependencies', () => {
    for (const [name, job] of Object.entries(jobs)) {
      const installs = JSON.stringify(job.steps ?? []).includes('bun install')
      expect(
        installs && job.permissions?.['id-token'] === 'write',
        `${name} installs and signs`,
      ).toBe(false)
    }
  })
})
