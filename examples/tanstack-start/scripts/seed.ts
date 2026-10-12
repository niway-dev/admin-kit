/**
 * Demo data for the admin panel: 40 waitlist entries, 4 people and 6
 * early-access requests.
 *
 *   bun run seed
 *
 * Deterministic and idempotent: every row has a fixed id or a unique email, so
 * running it again adds nothing. The seeded people have no password and cannot
 * sign in; sign up yourself and run `bun run make-admin <email>`.
 */
import { createDb, schema } from '../src/server/db.server'

const DAY = 86_400_000
const NOW = Date.now()

const FIRST = ['ana', 'marco', 'lucia', 'diego', 'sofia', 'mateo', 'valeria', 'tomas']
const LAST = ['torres', 'diaz', 'vega', 'rojas', 'paz']
const DOMAINS = ['gmail.com', 'acme.io', 'northwind.co', 'hey.com']
const SOURCES = ['home', 'product-hunt', 'referral', 'newsletter']
const STATUSES = ['pending', 'pending', 'approved', 'completed', 'rejected', 'pending'] as const

const db = await createDb(process.env.DATABASE_URL ?? 'file:./local.db')

const existing = await db
  .select({ position: schema.waitlistEntry.position })
  .from(schema.waitlistEntry)
const firstPosition = existing.reduce((max, row) => Math.max(max, row.position), 0) + 1

const WAITLIST = 40
for (let i = 0; i < WAITLIST; i++) {
  // Index arithmetic instead of a random generator keeps the rows identical on every run.
  const email = `${FIRST[i % FIRST.length]}.${LAST[i % LAST.length]}${i}@${DOMAINS[i % DOMAINS.length]}`
  const status = STATUSES[i % STATUSES.length]!
  const createdAt = NOW - (WAITLIST - i) * DAY
  await db
    .insert(schema.waitlistEntry)
    .values({
      id: `seed-w-${i}`,
      email,
      source: SOURCES[i % SOURCES.length],
      locale: i % 3 === 0 ? 'es' : 'en',
      status,
      position: firstPosition + i,
      createdAt: new Date(createdAt),
      decidedAt: status === 'pending' ? null : new Date(createdAt + DAY),
    })
    .onConflictDoNothing()
}

const people = ['Ana Torres', 'Marco Diaz', 'Lucia Vega', 'Diego Rojas'].map((name, i) => ({
  id: `seed-u-${i}`,
  name,
  email: `${name.toLowerCase().replace(' ', '.')}@acme.io`,
}))
for (const person of people) {
  await db
    .insert(schema.user)
    .values({
      ...person,
      emailVerified: true,
      createdAt: new Date(NOW - 30 * DAY),
      updatedAt: new Date(NOW - 30 * DAY),
    })
    .onConflictDoNothing()
}

// One request per person and feature at most: that pair is the unique key.
const REQUESTS = [
  { person: 0, feature: 'cloud-beta', status: 'pending', note: 'We sync 40k files a day.' },
  { person: 1, feature: 'cloud-beta', status: 'approved', note: null },
  { person: 2, feature: 'cloud-beta', status: 'rejected', note: 'Need this for our rollout.' },
  { person: 3, feature: 'cloud-beta', status: 'revoked', note: null },
  { person: 0, feature: 'alpha', status: 'approved', note: 'Happy to give feedback.' },
  { person: 1, feature: 'alpha', status: 'pending', note: null },
] as const
for (const [i, request] of REQUESTS.entries()) {
  const person = people[request.person]!
  const createdAt = NOW - (REQUESTS.length - i) * DAY
  await db
    .insert(schema.earlyAccess)
    .values({
      id: `seed-e-${i}`,
      userId: person.id,
      feature: request.feature,
      status: request.status,
      note: request.note,
      requestKey: `${person.id}:${request.feature}`,
      createdAt: new Date(createdAt),
      decidedAt: request.status === 'pending' ? null : new Date(createdAt + DAY),
    })
    .onConflictDoNothing()
}

console.info(
  `seeded ${WAITLIST} waitlist entries, ${people.length} people and ${REQUESTS.length} early-access requests`,
)
