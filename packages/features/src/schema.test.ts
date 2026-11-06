import { generateDrizzleSchema, generatePrismaSchema } from 'auth/api'
import { admin } from 'better-auth/plugins'
import { describe, expect, it } from 'vitest'
import { features } from './plugin'

// The schema is what a host's migrations are built from, so it is snapshotted
// as the generated files a consumer would commit: `auth generate` output for
// Drizzle (pg) and Prisma (postgresql). A diff here is a schema change.

const variants = {
  default: features({ registry: { alpha: { default: false } } }),
  custom: features({
    registry: { 'cloud-beta': { default: false, labs: true }, alpha: { default: true } },
    schema: {
      featureState: {
        modelName: 'flag_state',
        fields: { key: 'flag_key', optInAllowed: 'opt_in_allowed' },
      },
      featureGrant: {
        modelName: 'flag_grant',
        fields: { key: 'flag_key', userId: 'account_id' },
      },
    },
  }),
}

const optionsFor = (plugin: ReturnType<typeof features<any>>) => ({
  plugins: [admin(), plugin],
})

describe.each(Object.entries(variants))('generated schema (%s)', (name, plugin) => {
  it('matches the Drizzle (pg) schema snapshot', async () => {
    const { code } = await generateDrizzleSchema({
      adapter: { id: 'drizzle', options: { provider: 'pg', adapterConfig: {} } } as never,
      options: optionsFor(plugin),
      file: '/nonexistent/auth-schema.ts',
    })
    await expect(code).toMatchFileSnapshot(`./__snapshots__/${name}.drizzle-pg.txt`)
  })

  it('matches the Prisma (postgresql) schema snapshot', async () => {
    const { code } = await generatePrismaSchema({
      adapter: { id: 'prisma', options: { provider: 'postgresql', adapterConfig: {} } } as never,
      options: optionsFor(plugin),
      file: '/nonexistent/schema.prisma',
    })
    await expect(code).toMatchFileSnapshot(`./__snapshots__/${name}.prisma`)
  })
})
