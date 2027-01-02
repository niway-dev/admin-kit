import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// The release pipeline is only as safe as these invariants. A red test here
// is cheaper than a tag that publishes unverified or an action that moved.

const DIR = '.github/workflows'

interface Step {
  name?: string
  uses?: string
  run?: string
  with?: Record<string, unknown>
  env?: Record<string, string>
}
interface Job {
  needs?: string | string[]
  environment?: unknown
  permissions?: Record<string, string>
  outputs?: Record<string, string>
  steps?: Step[]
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

  it('reads the Bun version from packageManager only (ADR 0203)', () => {
    const offenders: string[] = []
    for (const [file, workflow] of workflows) {
      for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
        for (const step of job.steps ?? []) {
          if (!step.uses?.startsWith('oven-sh/setup-bun@')) continue
          if (step.with?.['bun-version'] || step.with?.['bun-version-file']) {
            offenders.push(`${file} ${name}`)
          }
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([])
    const root = JSON.parse(readFileSync('package.json', 'utf8')) as { packageManager?: string }
    // A malformed field makes setup-bun fall back to `latest` silently.
    expect(root.packageManager).toMatch(/^bun@\d+\.\d+\.\d+$/)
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

  const stepRun = (job: string, name: string) =>
    (jobs[job]?.steps ?? []).find((s) => s.name === name)?.run ?? ''

  it('publishes only from a v* tag push', () => {
    expect(release?.on?.push?.tags).toEqual(['v*'])
  })

  it('has exactly one job holding id-token: write', () => {
    expect(publishers).toHaveLength(1)
  })

  it('publishes to public npm with provenance, from the verified tarball', () => {
    const text = readFileSync(join(DIR, 'release.yml'), 'utf8')
    expect(text).toMatch(/registry\.npmjs\.org/)
    // Leading `./` keeps npm from parsing `tarball/<file>.tgz` as a GitHub repo shorthand.
    for (const dir of ['admin-kit', 'convex']) {
      expect(text).toContain(`npm publish ./tarball/${dir}/*.tgz --provenance --access public`)
    }
    expect(text).toMatch(/bun pm pack/)
  })

  it('checks both package versions against the tag', () => {
    const run = stepRun('verify', 'Check the tag matches the package versions')
    expect(run).toContain('for PACKAGE in admin-kit convex; do')
    expect(run).toContain('./packages/${PACKAGE}/package.json')
    expect(run).toContain('"v${VERSION}"')
  })

  it('packs each package into its own directory and rejects unresolved ranges', () => {
    const run = stepRun('verify', 'Pack the tarballs')
    // One directory each: `niway-admin-kit-*.tgz` also matches the Convex tarball.
    expect(run).toContain('destination="$RUNNER_TEMP/tarball/$1"')
    expect(run).toContain('pack admin-kit admin_kit\n')
    expect(run).toContain('pack convex convex\n')
    expect(run).toContain(`grep -Eq '"(catalog|workspace):'`)
    // The Convex component must depend on the kit released with it.
    expect(run).toContain('RANGE="\\"niway-admin-kit\\": \\"^${GITHUB_REF_NAME#v}\\""')
    expect(run).toContain('grep -F "$RANGE"')
  })

  it('ships exactly the two tarballs, the dependency before its dependent', () => {
    const [, publish] = publishers[0] ?? []
    const runs = (publish?.steps ?? []).flatMap((s) => (s.run ? [s.run.trim()] : []))
    expect(runs).toEqual([
      'tar -tzf ./tarball/admin-kit/*.tgz',
      'tar -tzf ./tarball/convex/*.tgz',
      'npm publish ./tarball/admin-kit/*.tgz --provenance --access public',
      'npm publish ./tarball/convex/*.tgz --provenance --access public',
    ])
  })

  it('publishes through trusted publishing, with no stored npm token', () => {
    const text = readFileSync(join(DIR, 'release.yml'), 'utf8')
    expect(text).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/)
    // npm 11.5.1+ speaks OIDC; Node 24 is the first line that ships it.
    const [, publish] = publishers[0] ?? []
    const setup = (publish?.steps ?? []).find((s) => s.uses?.startsWith('actions/setup-node@'))
    expect(Number(setup?.with?.['node-version'])).toBeGreaterThanOrEqual(24)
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

  it('runs the actor gate before checkout, then the ancestry and version checks (ADR 0201)', () => {
    const steps = jobs.verify?.steps ?? []
    const gate = steps.findIndex((s) => s.run?.includes('RELEASE_ACTOR'))
    const checkout = steps.findIndex((s) => s.uses?.startsWith('actions/checkout@'))
    expect(gate).toBeGreaterThanOrEqual(0)
    expect(gate).toBeLessThan(checkout)
    const runs = JSON.stringify(steps)
    expect(runs).toContain('merge-base --is-ancestor')
    expect(runs).toContain('v${VERSION}')
  })

  it('publishes from the downloaded tarball without checkout or install', () => {
    const [, publish] = publishers[0] ?? []
    const steps = publish?.steps ?? []
    expect(steps.some((s) => s.uses?.startsWith('actions/checkout@'))).toBe(false)
    for (const step of steps) {
      if (!step.run) continue
      expect(step.run, 'publish runs only tar and npm publish').toMatch(/^(tar |npm publish )/)
    }
  })

  it('records the checksum in a job that cannot sign', () => {
    const record = jobs.record
    expect(record, 'record job').toBeTruthy()
    expect([record?.needs ?? []].flat()).toEqual(expect.arrayContaining(['verify', 'publish']))
    expect(record?.permissions?.['id-token']).toBeUndefined()
    expect(JSON.stringify(record?.steps ?? [])).not.toContain('bun install')
    // A re-run after a partial failure must not append the section twice.
    expect(JSON.stringify(record?.steps ?? [])).toContain("grep -q '^## Integrity$'")
  })

  it('records both checksums under Integrity', () => {
    const step = (jobs.record?.steps ?? []).find((s) => s.run?.includes('## Integrity'))
    for (const output of ['admin_kit', 'convex']) {
      for (const kind of ['tarball', 'sha512']) {
        const key = `${output}_${kind}`
        const name = key.toUpperCase()
        expect(jobs.verify?.outputs?.[key]).toBe(`\${{ steps.pack.outputs.${key} }}`)
        expect(step?.env?.[name]).toBe(`\${{ needs.verify.outputs.${key} }}`)
        expect(step?.run).toContain(`"$${name}"`)
      }
    }
    expect(step?.run?.match(/sha512-%s/g)).toHaveLength(2)
  })
})

describe('release-please', () => {
  it('uses the dedicated RELEASE_PLEASE_TOKEN PAT instead of GITHUB_TOKEN (ADR 0202 fallback)', () => {
    const job = workflows.get('release-please.yml')?.jobs?.['release-please']
    expect(job?.permissions).toEqual({})
    const step = (job?.steps ?? []).find((s) =>
      s.uses?.startsWith('googleapis/release-please-action@'),
    )
    expect(step?.with?.token).toBe('${{ secrets.RELEASE_PLEASE_TOKEN }}')
  })

  it('releases both published packages from one version and one v* tag', () => {
    const config = JSON.parse(readFileSync('release-please-config.json', 'utf8')) as {
      packages: Record<string, { 'include-component-in-tag'?: boolean; 'extra-files'?: unknown[] }>
    }
    expect(Object.keys(config.packages)).toEqual(['.'])
    expect(config.packages['.']?.['include-component-in-tag']).toBe(false)
    expect(config.packages['.']?.['extra-files']).toEqual(
      ['admin-kit', 'convex'].map((dir) => ({
        type: 'json',
        path: `packages/${dir}/package.json`,
        jsonpath: '$.version',
      })),
    )
  })

  it('keeps pre-1.0 breaking changes in 0.x', () => {
    const config = JSON.parse(readFileSync('release-please-config.json', 'utf8')) as Record<
      string,
      unknown
    >
    expect(config['bump-minor-pre-major']).toBe(true)
  })
})
