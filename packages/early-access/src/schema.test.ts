import { generateDrizzleSchema, generatePrismaSchema } from 'auth/api'
import { admin } from 'better-auth/plugins'
import { describe, expect, it } from 'vitest'
import { earlyAccess } from './plugin'

// The schema is what a host's migrations are built from, so it is snapshotted
// as the generated files a consumer would commit: `auth generate` output for
// Drizzle and Prisma for every dialect. A diff here is a schema change.

const variants = {
  default: earlyAccess({ features: ['alpha'] }),
  custom: earlyAccess({
    features: ['cloud-beta', 'alpha'],
    schema: {
      earlyAccess: {
        modelName: 'feature_access',
        fields: { feature: 'feature_name', createdAt: 'asked_at', userId: 'account_id' },
      },
    },
    additionalFields: {
      plan: { type: ['free', 'pro'], required: true },
      company: { type: 'string' },
      seats: { type: 'number' },
      newsletter: { type: 'boolean' },
      invitedAt: { type: 'date' },
      orgId: { type: 'string', references: { model: 'session', onDelete: 'cascade' } },
    },
  }),
}

const optionsFor = (plugin: ReturnType<typeof earlyAccess<any, any>>) => ({
  plugins: [admin(), plugin],
})

const drizzleProviders = ['pg', 'sqlite', 'mysql'] as const
const prismaProviders = ['postgresql', 'sqlite', 'mysql'] as const

/** What Prisma rejects: a field with two `@relation` attributes, or two fields with one name. */
function prismaProblems(code: string) {
  const problems: string[] = []
  let model = ''
  const names = new Set<string>()
  for (const line of code.split('\n')) {
    const header = line.match(/^model (\w+) \{/)
    if (header) {
      model = header[1]!
      names.clear()
      continue
    }
    const field = line.match(/^\s+(\w+)\s+\S+/)
    if (!model || !field || line.trim().startsWith('@@')) continue
    if (names.has(field[1]!)) problems.push(`${model}.${field[1]} is declared twice`)
    names.add(field[1]!)
    if ((line.match(/@relation\(/g) ?? []).length > 1) {
      problems.push(`${model}.${field[1]} has more than one @relation`)
    }
  }
  return problems
}

describe.each(Object.entries(variants))('generated schema (%s)', (name, plugin) => {
  it.each(drizzleProviders)('matches the Drizzle (%s) schema snapshot', async (provider) => {
    const { code } = await generateDrizzleSchema({
      adapter: { id: 'drizzle', options: { provider, adapterConfig: {} } } as never,
      options: optionsFor(plugin),
      file: '/nonexistent/auth-schema.ts',
    })
    await expect(code).toMatchFileSnapshot(`./__snapshots__/${name}.drizzle-${provider}.txt`)
  })

  it.each(prismaProviders)('matches the Prisma (%s) schema snapshot', async (provider) => {
    const { code } = await generatePrismaSchema({
      adapter: { id: 'prisma', options: { provider, adapterConfig: {} } } as never,
      options: optionsFor(plugin),
      file: '/nonexistent/schema.prisma',
    })
    expect(prismaProblems(code!)).toEqual([])
    await expect(code).toMatchFileSnapshot(
      `./__snapshots__/${name}.${provider === 'postgresql' ? 'prisma' : `prisma-${provider}`}`,
    )
  })

  it('declares the indexes the panel filters and sorts by', async () => {
    const { code } = await generateDrizzleSchema({
      adapter: { id: 'drizzle', options: { provider: 'pg', adapterConfig: {} } } as never,
      options: optionsFor(plugin),
      file: '/nonexistent/auth-schema.ts',
    })
    expect(code).toMatch(/index\(/)
  })
})
