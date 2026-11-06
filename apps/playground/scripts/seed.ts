/**
 * Dev-only demo data: about 80 waitlist entries, 24 people and about 30
 * early-access requests, so the admin panel has something to show.
 *
 *   bun run seed          (from apps/playground)
 *
 * It writes straight to the SQLite file the playground uses (`DATABASE_URL`,
 * default `file:./local.db`), after applying the migrations. Running it again
 * adds nothing: every row has a fixed id or a unique email. The seeded people
 * have no password, so they cannot sign in; sign in as the admin you created.
 */
import { createDb, schema } from '../src/db'

const DAY = 86_400_000
const NOW = Date.now()

// A small deterministic generator, so every run seeds the same rows.
function rng(seed: number) {
  let state = seed
  return () => {
    state = (state * 16807) % 2147483647
    return (state - 1) / 2147483646
  }
}
const random = rng(7)
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!

const FIRST = [
  'ana',
  'marco',
  'lucia',
  'diego',
  'sofia',
  'mateo',
  'valeria',
  'tomas',
  'camila',
  'nicolas',
  'julia',
  'pablo',
  'elena',
  'hugo',
  'maria',
  'leo',
  'paula',
  'ivan',
  'sara',
  'bruno',
  'noa',
  'alex',
  'irene',
  'david',
]
const LAST = [
  'torres',
  'diaz',
  'vega',
  'rojas',
  'paz',
  'molina',
  'ortega',
  'rivas',
  'leon',
  'castro',
  'navarro',
  'soto',
  'herrera',
  'silva',
  'nunez',
  'campos',
]
const DOMAINS = [
  'gmail.com',
  'acme.io',
  'northwind.co',
  'fastmail.com',
  'hey.com',
  'studio.dev',
  'proton.me',
  'lumen.app',
]
const COMPANIES = [
  'Acme',
  'Northwind',
  'Lumen',
  'Studio Ocho',
  null,
  'Parcel',
  'Kite Labs',
  'Brava',
  'Orbit',
  null,
  'Quanta',
  'Nido',
]
const SOURCES = ['landing', 'product-hunt', 'referral', 'newsletter', 'twitter']
const FEATURES = ['cloud-beta', 'alpha', 'ai-assist']
const NOTES = [
  'We sync 40k files a day, happy to give feedback.',
  'Need this for our team rollout.',
  null,
  'Tried the preview, would love more.',
  null,
  'Migrating from a competitor next month.',
  'Our designers keep asking for it.',
  null,
]

const db = await createDb(process.env.DATABASE_URL ?? 'file:./local.db')

const WAITLIST = 80
const existing = await db
  .select({ position: schema.waitlistEntry.position })
  .from(schema.waitlistEntry)
const firstPosition = existing.reduce((max, row) => Math.max(max, row.position), 0) + 1

const seen = new Set<string>()
const waitlist: (typeof schema.waitlistEntry.$inferInsert)[] = []
for (let i = 0; i < WAITLIST; i++) {
  const first = pick(FIRST)
  const last = pick(LAST)
  let email = `${first}.${last}@${pick(DOMAINS)}`
  if (seen.has(email)) email = `${first}${last[0]}${i}@${pick(DOMAINS)}`
  seen.add(email)
  const roll = random()
  const status =
    i > 62
      ? roll < 0.85
        ? 'pending'
        : 'approved'
      : roll < 0.3
        ? 'pending'
        : roll < 0.6
          ? 'approved'
          : roll < 0.82
            ? 'completed'
            : 'rejected'
  const createdAt =
    NOW - Math.round((WAITLIST - i) * 0.9 * DAY) - Math.floor(random() * 8) * 3_600_000
  waitlist.push({
    id: `seed-w-${i}`,
    email,
    source: pick(SOURCES),
    locale: random() < 0.7 ? 'en' : 'es',
    status,
    position: firstPosition + i,
    company: pick(COMPANIES),
    createdAt: new Date(createdAt),
    decidedAt: status === 'pending' ? null : new Date(createdAt + Math.ceil(random() * 5) * DAY),
  })
}
for (const row of waitlist) await db.insert(schema.waitlistEntry).values(row).onConflictDoNothing()

const people = Array.from({ length: 24 }, (_, i) => {
  const first = FIRST[i % FIRST.length]!
  const last = LAST[(i * 5) % LAST.length]!
  const name = `${first[0]!.toUpperCase()}${first.slice(1)} ${last[0]!.toUpperCase()}${last.slice(1)}`
  return { id: `seed-u-${i}`, name, email: `${first}.${last}.${i}@${pick(DOMAINS)}` }
})
for (const person of people) {
  await db
    .insert(schema.user)
    .values({
      ...person,
      emailVerified: true,
      createdAt: new Date(NOW - 60 * DAY),
      updatedAt: new Date(NOW - 60 * DAY),
    })
    .onConflictDoNothing()
}

// One request per person and feature at most: that pair is the unique key.
let requests = 0
for (let i = 0; i < 40 && requests < 30; i++) {
  const person = people[i % people.length]!
  const feature = FEATURES[i % 3 === 0 ? 1 : i % 2 === 0 ? 2 : 0]!
  const roll = random()
  const status =
    feature === 'alpha'
      ? roll < 0.85
        ? 'approved'
        : 'revoked'
      : roll < 0.4
        ? 'pending'
        : roll < 0.75
          ? 'approved'
          : roll < 0.9
            ? 'rejected'
            : 'revoked'
  const createdAt = NOW - Math.round((40 - i) * 1.2 * DAY) - Math.floor(random() * 9) * 3_600_000
  const inserted = await db
    .insert(schema.earlyAccess)
    .values({
      id: `seed-e-${i}`,
      userId: person.id,
      feature,
      status,
      note: pick(NOTES),
      requestKey: `${person.id}:${feature}`,
      createdAt: new Date(createdAt),
      decidedAt: status === 'pending' ? null : new Date(createdAt + Math.ceil(random() * 3) * DAY),
    })
    .onConflictDoNothing()
  if (inserted.rowsAffected > 0) requests++
}

console.info(
  `seeded ${WAITLIST} waitlist entries, ${people.length} people and ${requests} early-access requests`,
)
