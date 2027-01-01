---
title: Where the data lives
description: Put the kit's tables in your app's database, or run the kit as a separate service with its own database next to an app on Convex, Firebase or any other backend.
---

The kit runs in one of two places:

| Setup                  | Use it when                                                                                 | You get                                                  | It costs                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| **In your app**        | Your app uses Better Auth on a SQL database, Hono on D1 or SQLite, or Convex (experimental) | One deploy, and the kit sees your users directly         | The kit's tables and migrations live in your database         |
| **A separate service** | Your app's database is Firebase or another the kit lacks, or you want Convex apart          | Any backend works, and the kit never touches your tables | A second deploy and database, a shared secret, a network call |

**Choose "in your app" when you can.** It is simpler, and a second service adds failures you would not have otherwise. For that setup follow [Getting started](/getting-started/) or the [Worker recipe](/providers/#a-cloudflare-worker-with-hono-d1-and-access), and skip the rest of this page.

There is no Firebase adapter: the kit cannot store its tables there, so the separate service is how you use the kit with it.

## In a Convex deployment (experimental)

`niway-admin-kit/adapters/convex` runs the kit inside your Convex deployment. It does not import `convex`: you pass it your own `defineTable`, `v`, database and router. Its shapes may change in a minor release.

| File                 | What you write                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `convex/schema.ts`   | `...defineConvexTables(models, { defineTable, v })` inside `defineSchema`                                                                        |
| `convex/adminKit.ts` | An `internalQuery` calling `kit.query`, and an `internalMutation` calling `kit.mutation`, where `kit` is `createConvexInternalStore({ models })` |
| `convex/http.ts`     | `convexHost` over `createConvexBridgeStore`, your add-on definitions, and `mountConvexHttpRoutes`                                                |

```ts
// convex/http.ts
const host = convexHost<ConvexKitCtx<ActionCtx>>({
  store: createConvexBridgeStore({
    refs: { query: internal.adminKit.read, mutation: internal.adminKit.write },
  }),
  identity: convexIdentity({ getUser: currentOperator }), // yours: returns { id, email, role } or null
  secret: process.env.ADMIN_KIT_SECRET!,
})

const http = httpRouter()
mountConvexHttpRoutes(http, {
  addons: [waitlistDefinition({ host })],
  runtime: { identity: host, admin: roleAdminCheck(), request: host.request, logger: host.logger },
  httpAction,
})
export default http
```

Before you rely on it:

- Wrap the store only in `internal*` functions. A public one would let any client write to the kit's tables without the admin check.
- Protect the public routes, such as the waitlist join, with a `captcha` (Turnstile, for example) or a `rateLimit` backed by shared storage. In-memory counters are not shared across Convex isolates, so `memoryRateLimit` does not hold a limit here.
- The routes send no CORS headers. Serve the panel from the same origin, or proxy these routes through your app.
- Lists, counts and pages are computed in memory over the rows an index selects, so Convex's per-function read limits bound how large a table can grow.
- The adapter is tested against an in-memory stand-in for Convex, not against a live deployment. Try it on a development deployment first.

## Who owns what

In a separate service, each side keeps its own data and asks the other for the rest:

```text
 operator ──> kit service (Worker + D1) ── who is this person? ───> your app
              flags, grants, waitlist   ── let this email in ─────> accounts, sign-up rules
                                        <── which flags are on? ──
```

- **Your app owns the accounts.** The kit asks for a person when an operator needs one, and a flag grant stores only the account id.
- **The kit owns its own records:** flag modes, grants and waitlist entries.
- **Your app owns every decision it cannot work without.** Sign-up must not wait for the kit. When an operator approves someone, the kit tells your app, and your app checks its own list.

| Add-on                           | As a separate service                                                                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`features`](/features/)         | Works. Your app reads the flags and falls back to its defaults when the kit does not answer. [Labs](/features/#the-labs-flow) flags do not: people turn those on as the signed-in user, which needs the same identity as early access |
| [`waitlist`](/waitlist/)         | Works, if an approval is pushed to your app. Entries stay `approved`: the kit does not see the sign-up, so nothing marks them `completed`                                                                                             |
| [`early-access`](/early-access/) | Needs more: its request button calls the kit as the signed-in user, so you must write an [identity](/providers/#the-seven-ports) that verifies your app's sessions                                                                    |

## Build it

This adds to the [Worker recipe](/providers/#a-cloudflare-worker-with-hono-d1-and-access), which covers the database, Cloudflare Access, captcha and rate limits. It needs `niway-admin-kit` 1.3 or later, the first version with `adapters/token`. The ports it uses are **experimental**: their shapes may change in a minor release.

### 1. Routes your app exposes

Four `POST` routes, over HTTPS, that answer JSON and refuse any request without `Authorization: Bearer <KIT_SHARED_SECRET>`. The paths are yours to choose; the kit does not call them, your code in step 2 does.

| Route                      | Body               | Answer                                                                       |
| -------------------------- | ------------------ | ---------------------------------------------------------------------------- |
| `/kit/users/find-by-email` | `{ email }`        | `{ user }`, or `{ user: null }`                                              |
| `/kit/users/find-by-ids`   | `{ ids }`          | `{ users }`, leaving out the ids it does not know                            |
| `/kit/users/search`        | `{ query, limit }` | `{ users }` whose email or name contains the query                           |
| `/kit/signups/allow`       | `{ email }`        | `{}`, once that email may sign up. Calling it twice must be the same as once |

A user is `{ id, email, name }` and nothing else. On Convex these are [HTTP actions](https://docs.convex.dev/functions/http-actions), served from your deployment's `.convex.site` address.

Use a secret of at least 32 random characters (`openssl rand -hex 32`), and compare it in constant time.

### 2. Ask your app about people

```ts
// src/app-people.ts
import { KitError } from 'niway-admin-kit'

export type AppEnv = { APP_URL: string; KIT_SHARED_SECRET: string }
type User = { id: string; email: string; name: string | null }

export async function askApp<T>(env: AppEnv, path: string, body: object): Promise<T> {
  const response = await fetch(`${env.APP_URL}/kit/${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.KIT_SHARED_SECRET}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    redirect: 'manual', // the secret goes to this address and no other
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) {
    throw new KitError('BAD_REQUEST', 'APP_UNAVAILABLE', `The app answered ${response.status}`)
  }
  return (await response.json()) as T
}

export function appPeople(env: AppEnv) {
  const findByIds = async (ids: readonly string[]) =>
    (await askApp<{ users: User[] }>(env, 'users/find-by-ids', { ids })).users
  return {
    findUserByEmail: async (_ctx: unknown, email: string) =>
      (await askApp<{ user: User | null }>(env, 'users/find-by-email', { email })).user,
    findUserById: async (_ctx: unknown, id: string) => (await findByIds([id]))[0] ?? null,
    // The list of grants still opens, without names, while the app is down.
    findUsersByIds: (_ctx: unknown, ids: readonly string[]) => findByIds(ids).catch(() => []),
    searchUsers: async (_ctx: unknown, query: string, limit: number) =>
      (await askApp<{ users: User[] }>(env, 'users/search', { query, limit })).users,
  }
}
```

In the recipe's `build(env)`, add those lookups to the identity. Operators still sign in through Access; only the people they look up come from your app:

```ts
const host = honoHost<Env>({
  store: createDrizzleStore({ db: (ctx) => drizzle(ctx.env.DB), tables }),
  identity: { ...cloudflareAccessIdentity({ teamDomain, aud, mapUser }), ...appPeople(env) },
  secret: (ctx) => ctx.env.KIT_SECRET,
})

const features = featuresDefinition({ host, registry: { 'new-editor': { default: false } } })
const waitlist = waitlistDefinition({
  host,
  hooks: {
    // Throws when the app is down: the panel shows the failure and offers Retry hook.
    onApprove: async ({ entry }) => {
      await askApp(env, 'signups/allow', { email: entry.email })
    },
  },
})
```

Pass both to `createHonoAdapter({ addons: [features, waitlist] })`, and build the tables from both: `[...featureModels(), ...waitlistModels({})]`, where `featureModels` is `buildModels` from `niway-admin-kit/features/definition`.

If the hook also sends an email, record each finished step with `ctx.patch()`, so [a retry](/waitlist/#failed-hooks-and-retry) does not repeat it.

### 3. Let your app read the flags

`/features/me` answers for the person signed in to the kit, and your users never are. Add one route that takes the account id and is guarded by the shared secret:

```ts
import { type HonoKitCtx } from 'niway-admin-kit/adapters/hono'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'
import { Hono } from 'hono'

// Only checks the secret. Never add it to the host's identity: that would make your app an admin.
const appToken = tokenIdentity<HonoKitCtx<Env>>({
  tokens: [{ name: 'app', token: env.KIT_SHARED_SECRET, readOnly: true }],
  request: (ctx) => ctx.request,
})

return new Hono<{ Bindings: Env }>()
  .get('/internal/flags', async (c) => {
    const ctx = { request: c.req.raw, env: c.env, executionCtx: undefined }
    if (!(await appToken.getUser(ctx))) return c.json({ error: 'unauthorized' }, 401)
    const userId = c.req.query('userId') ?? null // null: a signed-out visitor
    return c.json({ flags: await features.service.evaluate(ctx, userId) })
  })
  .route('/', createHonoAdapter<Env>({ host, addons: [features, waitlist] /* ... */ }))
```

If Access covers the whole hostname, add a bypass policy for exactly `/internal/flags`, or your app gets the sign-in page instead of the flags.

### 4. Read them from your app

Call it from your app's server, never from the browser: the secret must not leave the server.

```ts
const defaults = { 'new-editor': false }

export async function readFlags(userId?: string): Promise<Record<string, boolean>> {
  const url = new URL('/internal/flags', process.env.KIT_URL)
  if (userId) url.searchParams.set('userId', userId)
  try {
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${process.env.KIT_SHARED_SECRET}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(1_500),
    })
    if (response.status !== 200) return defaults
    return { ...defaults, ...(await response.json()).flags }
  } catch {
    return defaults
  }
}
```

Take `userId` from your app's own session, never from the request, or anyone could read another person's flags.

## When one side is down

| Down            | What still works                                                         | What does not                                                                                 |
| --------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| The kit service | Your app and its sign-up. Flags use your defaults                        | The panel, and joining the waitlist                                                           |
| Your app        | The panel, flag modes, and the list of grants, with ids instead of names | Finding or granting to a person. An approval is saved, and its hook can be retried afterwards |

## Before you ship

- Deploy your app's routes before the kit service that calls them.
- Your app refuses the four routes without the secret, and the kit answers 401 on `/internal/flags` without it.
- Grant a flag to a test account by email, and read it from your app.
- Approve a test entry, and sign up with that email.
- Stop the kit service: people can still sign up and use the app.
- Then follow the [production checklist](/production-checklist/).

## A real example

Kaipu Record predates the Convex adapter. Its product backend is on Convex, and its operator panel is a separate Worker with its own D1. The code is public: the [Worker that asks Convex about people](https://github.com/niway-dev/kaipu-record/blob/main/apps/ops/src/kaipu-people.ts), the [routes on the Convex side](https://github.com/niway-dev/kaipu-record/blob/main/apps/cloud/convex/lib/opsRoutes.ts) and [its design decisions](https://github.com/niway-dev/kaipu-record/blob/main/apps/documentation/src/content/docs/features/ops-panel.md). It uses the Better Auth adapter where this page uses Hono, and only the `features` add-on: invitations live in Convex.
