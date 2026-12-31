---
title: Providers
description: Run the add-ons on your own stack - the seven provider ports, the Better Auth adapter, and a Cloudflare Worker recipe with Hono, D1, Access, Turnstile and Resend.
---

Every add-on needs the same few things from the app it runs in: who is calling, where records live, how routes are served, and optionally email, captcha and a rate limiter. Each of those is a **port**, a small interface. Better Auth fills them all through one adapter. Another stack fills them with others, and Better Auth is never installed. To choose between your app's database and one of the kit's own, see [Where the data lives](/where-data-lives/).

Everything on this page is **experimental** until 1.0: the shapes may change in a minor release. The Better Auth plugins (`waitlist()`, `earlyAccess()`, `features()`) remain the stable entry points.

## The seven ports

| Port       | What it answers                         | Adapters in the kit                                                                        |
| ---------- | --------------------------------------- | ------------------------------------------------------------------------------------------ |
| Identity   | Who is calling, and user lookups        | Better Auth session, `cloudflareAccessIdentity`, `tokenIdentity`, `composeIdentity([...])` |
| Store      | Where records live                      | Better Auth's database adapter, `createDrizzleStore`                                       |
| Schema     | How the models become tables            | Better Auth's `mergeSchema`, `defineDrizzleSqliteTables`, `sqliteMigrationSql`             |
| Transport  | How routes are served                   | Better Auth endpoints, `createHonoAdapter`                                                 |
| Email      | Sends mail from hooks (`ctx.email`)     | `resendEmail`, `cloudflareEmail`, `smtpEmail`, `memoryEmail`                               |
| Captcha    | Verifies a token before public writes   | `turnstileCaptcha`, `betterAuthCaptchaPassthrough`, `testCaptcha`                          |
| Rate limit | Limits public routes per client address | Better Auth's limiter, `cloudflareRateLimit`, `memoryRateLimit`                            |

Each optional peer loads only from its own entry point:

| You use                 | Install       | Import from                                                                               |
| ----------------------- | ------------- | ----------------------------------------------------------------------------------------- |
| The Better Auth plugins | `better-auth` | `niway-admin-kit/waitlist`, `/early-access`, `/features`, `/adapters/better-auth`         |
| The add-ons elsewhere   | nothing extra | `niway-admin-kit/waitlist/definition`, `/early-access/definition`, `/features/definition` |
| Hono                    | `hono`        | `niway-admin-kit/adapters/hono`                                                           |
| Drizzle                 | `drizzle-orm` | `niway-admin-kit/adapters/drizzle`                                                        |

## On Better Auth

Nothing changes: install the plugins as the [waitlist guide](/waitlist/) shows. Better Auth serves the routes, its session is the identity, its database adapter is the store and its limiter enforces the rate limits. To verify captcha tokens in the kit instead of Better Auth's `captcha()` plugin, pass `captcha: turnstileCaptcha(...)` to `waitlist()`.

## Machine access with a token

The [operator CLI](/cli/#operate-from-the-terminal), scripts and agents have no browser session. `tokenIdentity` lets them in with `Authorization: Bearer`. Put it in front of the identity people sign in with, using `composeIdentity`.

On Better Auth, pass the result as `identity` to each add-on you use: `waitlist()`, `earlyAccess()` and `features()` all take it.

```ts
import { composeIdentity } from 'niway-admin-kit'
import { betterAuthIdentity, type BetterAuthCtx } from 'niway-admin-kit/adapters/better-auth'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'

const token = process.env.ADMIN_KIT_TOKEN
const identity = token
  ? composeIdentity([
      tokenIdentity<BetterAuthCtx>({
        tokens: [{ name: 'ops-agent', token }],
        request: (ctx) => ctx.request,
      }),
      betterAuthIdentity,
    ])
  : undefined

// waitlist({ identity }), earlyAccess({ features, identity }), features({ registry, identity })
```

On the Hono adapter, give the composed identity to `honoHost`. In the Worker recipe below, with `ADMIN_KIT_TOKEN` and `ADMIN_KIT_READ_TOKEN` added to `Env` as optional secrets:

```ts
import { composeIdentity } from 'niway-admin-kit'
import { type HonoKitCtx } from 'niway-admin-kit/adapters/hono'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'

// Inside build(env):
const access = cloudflareAccessIdentity({ teamDomain, aud, mapUser }) // as in the recipe
// Only the secrets that are set: an unset one would make tokenIdentity throw.
const tokens = [
  ...(env.ADMIN_KIT_TOKEN ? [{ name: 'ops-agent', token: env.ADMIN_KIT_TOKEN }] : []),
  ...(env.ADMIN_KIT_READ_TOKEN
    ? [{ name: 'reporting', token: env.ADMIN_KIT_READ_TOKEN, readOnly: true }]
    : []),
]
const identity =
  tokens.length > 0
    ? composeIdentity([
        tokenIdentity<HonoKitCtx<Env>>({ tokens, request: (ctx) => ctx.request }),
        access,
      ])
    : access
```

The CLI sends only `Authorization`, so a Cloudflare Access application in front of the admin routes turns it away before the Worker sees the request.

What a token is:

- **A secret of at least 32 characters**, for example from `openssl rand -hex 32`. `tokenIdentity` throws on a missing, short or repeated token, so give it only the variables that are set, and leave it out when none is.
- **An admin with its own name.** The acting user is `token:<name>`, which the audit log records, with the role `admin`. If your admin check expects another role, pass `role`. A check by user id or a column of your user table does not match it: it has no row there.
- **A machine, not a person.** It works on admin routes. Routes for the signed-in person (early access `request` and `status`, Labs) and `/waitlist/status` without a status link answer it 401. Routes that work signed in or out, such as `/features/me`, treat it as signed out. This holds even when the request also carries a session: a valid token comes first.
- **Read-only when you say so.** `readOnly: true` accepts only `GET` and `HEAD`.
- **Never an error on its own.** An unknown token, or a read-only token on a `POST`, falls through to the next provider: you get 401, unless the same request also carries an admin session.

`cookieName` also accepts the token from a cookie, which is how `up` signs you in. The kit does no CSRF or `Origin` check of its own, so set it only for a panel you serve yourself, with an `HttpOnly`, `SameSite=Lax` or `Strict` cookie.

## A Cloudflare Worker with Hono, D1 and Access

This recipe serves the waitlist and early access from a Worker, stores them in D1, signs operators in through Cloudflare Access, checks Turnstile on the public join and sends mail with Resend. Better Auth is not installed.

```bash
bun add niway-admin-kit hono drizzle-orm
```

### 1. Create the tables

The add-ons describe their models; the kit turns them into SQL. Write it to a migration once, and again when you add fields:

```ts
// src/kit-models.ts: shared by the Worker and the SQL script
import { buildModels as earlyAccessModels } from 'niway-admin-kit/early-access/definition'
import { buildModels as waitlistModels } from 'niway-admin-kit/waitlist/definition'

export const additionalFields = { inviteSentAt: { type: 'date', input: false } } as const
export const models = [...waitlistModels(additionalFields), ...earlyAccessModels({})]
```

```ts
// scripts/kit-sql.ts
import { sqliteMigrationSql } from 'niway-admin-kit/adapters/drizzle'
import { models } from '../src/kit-models'

console.log(sqliteMigrationSql(models).join('\n'))
```

```bash
bun scripts/kit-sql.ts > migrations/0001_admin_kit.sql
wrangler d1 migrations apply DB
```

The statements are `CREATE ... IF NOT EXISTS`; changing an existing table is a migration you write. A default the kit computes, such as `createdAt`, has no SQL default: the store fills it, so a seed script that inserts rows directly must set it. No foreign keys are declared: behind Access there is no `user` table to point at.

### 2. Build the app

Bindings and secrets live on `env`, so the app is built on the first request:

```ts
// src/worker.ts
import { cloudflareClientIp } from 'niway-admin-kit'
import { cloudflareAccessIdentity } from 'niway-admin-kit/adapters/cloudflare-access'
import { createDrizzleStore, defineDrizzleSqliteTables } from 'niway-admin-kit/adapters/drizzle'
import { cloudflareRateLimit, createHonoAdapter, honoHost } from 'niway-admin-kit/adapters/hono'
import { earlyAccessDefinition } from 'niway-admin-kit/early-access/definition'
import { turnstileCaptcha } from 'niway-admin-kit/providers/captcha'
import { resendEmail } from 'niway-admin-kit/providers/email'
import { waitlistDefinition } from 'niway-admin-kit/waitlist/definition'
import { drizzle } from 'drizzle-orm/d1'
import { additionalFields, models } from './kit-models'

type Env = {
  DB: D1Database
  KIT_LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> }
  KIT_SECRET: string
  TURNSTILE_SECRET: string
  RESEND_API_KEY: string
}

const tables = defineDrizzleSqliteTables(models)

function build(env: Env) {
  const host = honoHost<Env>({
    store: createDrizzleStore({ db: (ctx) => drizzle(ctx.env.DB), tables }),
    identity: cloudflareAccessIdentity({
      teamDomain: 'https://your-team.cloudflareaccess.com',
      aud: 'your-application-aud-tag',
      // Access decides who reaches the admin routes; this decides who is an admin.
      mapUser: (claims) => ({
        role: (claims.groups as string[] | undefined)?.includes('operators') ? 'admin' : null,
      }),
    }),
    secret: (ctx) => ctx.env.KIT_SECRET,
  })

  const waitlist = waitlistDefinition({
    host,
    additionalFields,
    email: resendEmail({ apiKey: env.RESEND_API_KEY, defaultFrom: 'team@example.com' }),
    maxBatchSize: 25,
    hooks: {
      onApprove: async ({ entry }, ctx) => {
        await ctx.email!.send({ to: entry.email, subject: 'You are in', text: 'Welcome aboard.' })
        await ctx.patch({ inviteSentAt: new Date() })
      },
    },
  })
  const earlyAccess = earlyAccessDefinition({ host, features: ['beta-dashboard'] })

  return createHonoAdapter<Env>({
    host,
    addons: [waitlist, earlyAccess],
    captcha: turnstileCaptcha({ secretKey: env.TURNSTILE_SECRET }),
    // `period` is the binding's period in wrangler config; Retry-After uses it.
    rateLimit: cloudflareRateLimit(() => env.KIT_LIMIT, { period: 60 }),
    clientIp: cloudflareClientIp,
  })
}

let app: ReturnType<typeof build> | undefined

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    app ??= build(env)
    return app.fetch(request, env, ctx)
  },
}
```

Do not put the whole Worker behind Access: visitors must reach the three public waitlist routes, `/api/admin-kit/waitlist/join`, `/waitlist/status` and `/waitlist/fields`, without a token. Scope the Access application to the panel and the admin routes, or put a bypass policy on those three. `cloudflareAccessIdentity` answers a request without a token as anonymous, and Turnstile plus the rate limit guard the join. Early access `request` and `status` need a signed-in user, so on this stack they serve people who also pass Access.

The routes answer under `/api/admin-kit`, so point the client there: `createAdminKitClient({ basePath: '/api/admin-kit' })` from `niway-admin-kit/admin`, which the panel and the React components take. The panel hides the add-ons the Worker does not serve.

### What the adapter checks for you

- **The order of checks is rate limit, captcha, admin check, input validation, then the handler.** A malformed body answers `400 INVALID_JSON` only after the first three, so it still counts against the limit. Better Auth differs here: it rejects a bad body before its other checks.
- **Every POST must be `application/json`**, even one that reads its input from the query string. Anything else answers `400 UNSUPPORTED_MEDIA_TYPE`. A cross-site form cannot send that type without a CORS preflight, so a page on another site cannot make an operator's browser, which carries the Access cookie, approve or reject.
- **A rate limiter needs a trusted client address.** `createHonoAdapter` throws at start without `clientIp`. Use `cloudflareClientIp` (`cf-connecting-ip`, which Cloudflare overwrites), never `x-forwarded-for`, which any client can set.
- **Errors keep the Better Auth shape:** `{ code, message }` with the status (`400`, `401`, `403`, `404`, `409`, `429`). A `429` also sets `Retry-After`. Any other error answers `500` without its message and is logged.
- **The secret must be at least 32 characters.** It signs the waitlist status links.

### Limits of this adapter

- `cloudflareRateLimit` uses the limit and period from the binding's wrangler config, not the route's `max` and `window`. Pass a function to use one binding per route key (`waitlist-join`, `waitlist-status`, `early-access-request`, ...).
- `memoryRateLimit` counts in one isolate and keeps at most 10,000 windows, dropping the oldest. It is for development and tests.
- The adapter reads the body before the rate limit runs, because the captcha token can travel in it. A body over 1 MB answers `400 BODY_TOO_LARGE`: refused unread when its `Content-Length` says so, and cut off at 1 MB when it is streamed without one. The platform's request timeout is what bounds a slow body.
- Behind Access there is no user directory. Early access lists requests with `user: null`, and an operator grant answers `400 USER_LOOKUP_UNAVAILABLE`. Give the identity port `findUserById` / `findUserByEmail` / `findUsersByIds` to enable them, and `searchUsers` to let an admin pick people from a list instead of typing an email. [A separate service](/where-data-lives/#2-ask-your-app-about-people) shows them over HTTP.
- The Drizzle store and schema are tested on libSQL, which is SQLite-compatible like D1; D1 itself is not in the test suite. Postgres is not supported yet.
- D1 binds at most 100 parameters per query, and an `in` filter binds one per item. The add-ons keep their lists short (statuses, the feature registry), so a features registry past about 90 keys can fail on D1.
- `drizzle-orm` 0.44 and 0.45 are supported.
