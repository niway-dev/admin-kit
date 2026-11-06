/**
 * Grants the Better Auth `admin` role to a user who already signed up:
 *
 *   bun run make-admin ada@example.com
 *
 * The admin plugin reads `user.role`, so the next request from that user is an
 * admin request: no sign-out needed.
 */
import { eq } from 'drizzle-orm'
import { createDb, schema } from '../src/server/db.server'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) {
  console.error('Usage: bun run make-admin <email>')
  process.exit(1)
}

const db = await createDb(process.env.DATABASE_URL ?? 'file:./local.db')
const updated = await db
  .update(schema.user)
  .set({ role: 'admin' })
  .where(eq(schema.user.email, email))
  .returning({ id: schema.user.id })

if (updated.length === 0) {
  console.error(`No user with the email ${email}. Sign up first.`)
  process.exit(1)
}
console.info(`${email} is now an admin`)
