import { generateDrizzleSchema, generatePrismaSchema } from 'auth/api'
import { admin } from 'better-auth/plugins'
import { describe, expect, it } from 'vitest'
import { waitlist } from './plugin'

// The schema is what a host's migrations are built from, so it is snapshotted
// as the generated files a consumer would commit: `auth generate` output for
// Drizzle (pg) and Prisma (postgresql). A diff here is a schema change.

const variants = {
  default: waitlist(),
  custom: waitlist({
    schema: {
      waitlistEntry: {
        modelName: 'early_list',
        fields: { email: 'email_address', createdAt: 'joined_at', userId: 'account_id' },
      },
    },
    additionalFields: {
      plan: { type: ['free', 'pro'], required: true },
      company: { type: 'string' },
      seats: { type: 'number' },
      newsletter: { type: 'boolean' },
      invitedAt: { type: 'date' },
      orgId: { type: 'string', references: { model: 'user', onDelete: 'cascade' } },
    },
  }),
}

const optionsFor = (plugin: ReturnType<typeof waitlist<any>>) => ({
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
