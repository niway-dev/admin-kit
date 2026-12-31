---
title: Getting started
description: Install niway-admin-kit from public npm and check the entry points.
---

`niway-admin-kit` is published on **public npm** under Apache-2.0. No registry setup or token is needed.

## 1. Install

```bash
bun add niway-admin-kit better-auth react react-dom
```

Every peer is optional. `better-auth` is the first supported host: the add-on plugins (`/waitlist`, `/early-access`, `/features`) and `/adapters/better-auth` need it. `react` and `react-dom` are only needed for `/react` and `/admin`. To run the add-ons on Hono and Drizzle without Better Auth, see [Providers](/providers/). For an app on Convex, Firebase or another backend, see [Where the data lives](/where-data-lives/).

### Or: an unreleased build from a tarball

To try an unreleased build (a branch, a demo, a CI job that tests a change), install the package from a tarball instead of npm.

From a checkout of the repository:

```bash
bun install
cd packages/admin-kit
bun run build
bun pm pack          # writes niway-admin-kit-<version>.tgz and resolves the catalog: ranges
```

Copy the tarball into your app and depend on it with a `file:` range:

```json
{
  "dependencies": {
    "niway-admin-kit": "file:./vendor/niway-admin-kit.tgz"
  }
}
```

Reinstall after every new pack: the tarball hash changes each time, so a stale lockfile entry will not pick it up.

[`examples/tanstack-start`](https://github.com/niway-dev/admin-kit/tree/main/examples/tanstack-start) is a complete app installed this way. From the repository root, `bun run example:install` builds the kit, packs it, copies the tarball to the example and reinstalls it there.

## 2. Entry points

| Import                                 | What it is                                             |
| -------------------------------------- | ------------------------------------------------------ |
| `niway-admin-kit`                      | Core: host adapter, lifecycle, hooks                   |
| `niway-admin-kit/waitlist`             | Waitlist add-on                                        |
| `niway-admin-kit/early-access`         | Early-access add-on                                    |
| `niway-admin-kit/features`             | Features add-on: typed flags and Labs opt-in           |
| `niway-admin-kit/client`               | Browser client for the kit's HTTP API                  |
| `niway-admin-kit/adapters/better-auth` | Better Auth host (`betterAuthHost`, `toApiError`, ...) |
| `niway-admin-kit/react`                | React bindings                                         |
| `niway-admin-kit/admin`                | Admin panel, which also takes your own sections        |
| `niway-admin-kit/ui`                   | Table and controls for those sections (experimental)   |
| `niway-admin-kit/admin.css`            | Precompiled panel stylesheet                           |

The [waitlist](/waitlist/) and [early access](/early-access/) add-ons and the [admin panel](/admin-panel/) are available. The panel has a section for each add-on you install. The [CLI](/cli/) does the wiring below for you; to hand the whole job to a coding agent, see [Install with an AI agent](/agents/).

## 3. Configure Better Auth

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { earlyAccess } from 'niway-admin-kit/early-access'
import { waitlist } from 'niway-admin-kit/waitlist'

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  // Every origin that calls the auth endpoints from a browser, including your own app's.
  trustedOrigins: ['http://localhost:3000'],
  database: /* your adapter */,
  emailAndPassword: { enabled: true },
  plugins: [admin(), waitlist(), earlyAccess({ features: ['beta'] })],
})
```

`trustedOrigins` must contain the origin (scheme, host and port) your app is served from. Better Auth rejects browser requests from any other origin, so an app on `http://localhost:3100` with `trustedOrigins` pointing at port 3000 fails every sign-in and every panel call with a `403 Invalid origin`. Add each environment's own origin.

### Mount the handler

Better Auth answers under `/api/auth/*`; your framework has to forward those requests to `auth.handler`. In **TanStack Start** that is a splat server route, `src/routes/api/auth/$.ts`:

```ts
import { createFileRoute } from '@tanstack/react-router'
import { auth } from '../../../server/auth'

const forward = ({ request }: { request: Request }) => auth.handler(request)

export const Route = createFileRoute('/api/auth/$')({
  server: { handlers: { GET: forward, POST: forward } },
})
```

The waitlist and early-access endpoints live under the same prefix, so this one route serves them all.

### Create the tables

The plugins add two models to your own database: `waitlistEntry` and `earlyAccess`.

**Kysely or Prisma:** run the Better Auth CLI. It reads your config, including any renamed columns, and writes or applies the schema.

```bash
npx auth generate   # or: npx auth migrate
```

**Drizzle:** the Better Auth adapter finds tables by the keys of the schema object you pass it, so the keys must be exactly `user`, `session`, `account`, `verification`, `waitlistEntry` and `earlyAccess` (plus whatever the `admin()` plugin adds: `user.role`, `user.banned`, `user.banReason`, `user.banExpires` and `session.impersonatedBy`). Add the two kit tables to your Drizzle schema, then generate a migration the usual way:

```ts
// src/db/schema.ts (next to your user, session, account and verification tables)
export const waitlistEntry = sqliteTable('waitlistEntry', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  source: text('source'),
  locale: text('locale'),
  status: text('status').notNull().default('pending'),
  position: integer('position').notNull(),
  userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
})

export const earlyAccess = sqliteTable('earlyAccess', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  feature: text('feature').notNull(),
  status: text('status').notNull().default('pending'),
  note: text('note'),
  requestKey: text('request_key').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
})
```

```ts
const db = drizzle(client, { schema }) // import * as schema from './db/schema'
betterAuth({ database: drizzleAdapter(db, { provider: 'sqlite', schema }) /* ... */ })
```

```bash
npx drizzle-kit generate   # writes the SQL migration
npx drizzle-kit migrate    # or apply it with your own migration runner
```

The columns above are the SQLite shape and the plugins' default names. Use the dialect's own column helpers for Postgres or MySQL. `npx auth generate --output src/db/schema.ts` also writes this file for you from your config, and is the safest way to stay in step with `waitlist({ schema })` renames. Each extra `additionalFields` entry is one more column on `waitlistEntry`.

## Before you go live

The defaults are meant for development. Read the [production checklist](/production-checklist/) before exposing the admin panel or the join endpoint to the internet.

## Try it locally

The repository includes a playground (TanStack Start + Hono + Drizzle + Better Auth):

```bash
bun install
bun run dev
```

Open http://localhost:3000 and create an account. To try the packed package in a separate app, run `bun run example:install` and follow [`examples/tanstack-start`](https://github.com/niway-dev/admin-kit/tree/main/examples/tanstack-start) (it serves on port 3100).
