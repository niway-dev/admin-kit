---
title: Convex
description: Run Admin Kit on Convex with the niway-admin-kit-convex component, and serve the panel from Cloudflare Workers.
---

`niway-admin-kit-convex` is a [Convex component](https://docs.convex.dev/components): the kit's tables live in their own namespace, outside your app's schema. The routes, hooks, auth and admin check stay in your app, and the panel is the same [`<AdminPanel />`](/admin-panel/) as everywhere else. It is **experimental**: its shapes may change in a minor release.

```text
 browser ──/api/admin-kit/*──> your Worker ──> convex/http.ts ──> components.adminKit
 <AdminPanel />                (proxy)         rate limit, captcha,   the kit's tables
                                               admin check, validation
```

## 1. Install

```bash
bun add niway-admin-kit niway-admin-kit-convex
```

Keep both packages on the same version. The component comes with the first release after 1.4.0. The panel also needs `react` and `react-dom`.

The [CLI](/cli/#convex) can start you off: `init` detects Convex, and `add waitlist` registers the component and prints the files below.

```bash
bunx niway-admin-kit init
bunx niway-admin-kit add waitlist   # or early-access, or features
```

## 2. Register the component

It sits next to the components you already use:

```ts
// convex/convex.config.ts
import { defineApp } from 'convex/server'
import betterAuth from '@convex-dev/better-auth/convex.config' // only if you use it
import adminKit from 'niway-admin-kit-convex/convex.config'

const app = defineApp()
app.use(betterAuth)
app.use(adminKit)
export default app
```

## 3. Say who is calling

`convex/identity.ts` maps your signed-in user to the kit's. This version works with any provider set up in `convex/auth.config.ts` that puts a `role` claim in the token:

```ts
// convex/identity.ts
import { composeIdentity } from 'niway-admin-kit'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'
import { type ConvexKitCtx, convexIdentity } from 'niway-admin-kit-convex'
import type { ActionCtx } from './_generated/server'

type Ctx = ConvexKitCtx<ActionCtx>

const people = convexIdentity<Ctx>({
  getUser: async (ctx) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return null
    return {
      id: user.subject,
      email: user.email ?? '',
      emailVerified: user.emailVerified === true,
      // 'admin' only for the people who run the panel.
      role: typeof user.role === 'string' ? user.role : null,
    }
  },
})

// The operator CLI signs in with ADMIN_KIT_TOKEN (32 characters or more).
// Read per request so `convex codegen`, initial deploy and `vi.stubEnv` in tests work.
const operator = convexIdentity<Ctx>({
  id: 'token',
  getUser: async (ctx) => {
    const token = process.env.ADMIN_KIT_TOKEN?.trim()
    if (!token) return null
    return tokenIdentity<Ctx>({
      tokens: [{ name: 'operator', token }],
      request: (c) => c.request,
    }).getUser(ctx)
  },
})

export const identity = composeIdentity<Ctx>([operator, people])
```

Reading `ADMIN_KIT_TOKEN` inside `getUser` rather than at module load avoids crashes when Convex analyses your modules during `convex codegen` or an initial deploy (before environment variables are available), and lets tests stub it with `vi.stubEnv`.

Granting by email and listing grants with names need user lookups: `findUserById`, `findUserByEmail`, and optionally `findUsersByIds` and `searchUsers`. Without them the panel shows user ids only.

### With Better Auth on Convex

With [`@convex-dev/better-auth`](https://github.com/get-convex/better-auth), replace `people` with the component's own lookups. `safeGetAuthUser` also checks that the session still exists, so a signed-out admin is refused before the token expires.

The standard `@convex-dev/better-auth` component's default `user` table **does not include a `role` column**, and reusing a product or workspace role (`owner`, `admin`) from your app for internal ops risks granting customers access to your admin panel. Pick whichever option fits your setup:

#### Option A: Built-in `adminRole` table (recommended, no local install)

`niway-admin-kit-convex` ships its own isolated `adminRole` table (`userId`, `role`, `grantedBy`) inside `components.adminKit`. Wrap `people` with `withAdminRoles(people, store)` so internal ops roles (`admin`, `support`, etc.) stay separate from your app's workspace roles and work on the standard `@convex-dev/better-auth` component with no local install:

```ts
import {
  type ConvexKitCtx,
  convexIdentity,
  createConvexComponentStore,
  withAdminRoles,
} from 'niway-admin-kit-convex'
import { components } from './_generated/api'
import { authComponent } from './auth' // your `createClient(components.betterAuth)`

type AuthUser = NonNullable<Awaited<ReturnType<typeof authComponent.safeGetAuthUser>>>

const toUser = (user: AuthUser) => ({
  id: String(user._id),
  email: user.email,
  name: user.name,
  emailVerified: user.emailVerified,
  role: null,
})

const store = createConvexComponentStore<Ctx>(components.adminKit)

const betterAuthPeople = convexIdentity<Ctx>({
  getUser: async (ctx) => {
    // Guard against identities without `sessionId` (e.g. `t.withIdentity(...)` in convex-test):
    // `safeGetAuthUser` throws a Convex validation error instead of returning null.
    const authIdentity = await ctx.auth.getUserIdentity()
    if (typeof authIdentity?.sessionId !== 'string') return null
    const user = await authComponent.safeGetAuthUser(ctx)
    return user ? toUser(user) : null
  },
  findUserById: async (ctx, id) => {
    const user = await authComponent.getAnyUserById(ctx, id)
    return user ? toUser(user) : null
  },
  findUserByEmail: async (ctx, email) => {
    const user = (await ctx.runQuery(components.betterAuth.adapter.findOne, {
      model: 'user',
      where: [{ field: 'email', value: email.toLowerCase() }],
    })) as AuthUser | null
    return user ? toUser(user) : null
  },
})

// Reads ops roles from `components.adminKit` (`adminRole`), ignoring any role on the host user.
// Pass `{ fallback: 'keep' }` if you also want an `ADMIN_EMAILS` bootstrap fallback.
const people = withAdminRoles(betterAuthPeople, store)
```

Grant or revoke internal roles from an `internalMutation` (callable via `npx convex run`, never from a browser):

```ts
// convex/adminRoles.ts
import { v } from 'convex/values'
import { createAdminRoles, createConvexComponentStore } from 'niway-admin-kit-convex'
import { components } from './_generated/api'
import { internalMutation } from './_generated/server'

const roles = createAdminRoles(createConvexComponentStore(components.adminKit))

export const set = internalMutation({
  args: { userId: v.string(), role: v.string() },
  handler: async (ctx, args) => {
    const row = await roles.setRole(ctx, args)
    return { userId: row.userId, role: row.role }
  },
})

export const revoke = internalMutation({
  args: { userId: v.string() },
  handler: (ctx, args) => roles.revokeRole(ctx, args.userId),
})
```

```bash
npx convex run adminRoles:set '{"userId":"<better-auth-user-id>","role":"admin"}'
```

#### Option B: Quick env-only setup (`ADMIN_EMAILS`, no local install)

If you only have a small fixed list of operators and prefer managing it in Convex environment variables, derive `role` in `toUser` from `ADMIN_EMAILS` (evaluated lazily per request and requiring `emailVerified`) so `roleAdminCheck()` works with no database rows or Better Auth migration:

```ts
// Read per request so `convex codegen`, initial deploy and `vi.stubEnv` in tests work.
const adminEmails = () =>
  new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )

const toUser = (user: AuthUser) => ({
  id: String(user._id),
  email: user.email,
  name: user.name,
  emailVerified: user.emailVerified,
  role: user.emailVerified && adminEmails().has(user.email.toLowerCase()) ? 'admin' : null,
})
```

Set the allowlist on your deployment:

```bash
npx convex env set ADMIN_EMAILS "you@example.com,teammate@example.com"
```

If you prefer an access policy in `convex/http.ts` over mapping `role`, you can also pass a policy chain (such as `policies.emailDomains` or `policies.custom`) to `runtime.admin`; see [Access policies](/access-policies/).

#### Option C: Better Auth `user.role` column (local install)

If you specifically want admin roles stored on Better Auth's own `user` table, follow the [`@convex-dev/better-auth` local install guide](https://labs.convex.dev/better-auth/features/local-install), enable Better Auth's `admin()` plugin in your local component schema, and read `user.role` in `toUser`:

```ts
const toUser = (user: AuthUser) => ({
  id: String(user._id),
  email: user.email,
  name: user.name,
  emailVerified: user.emailVerified,
  role: (user as { role?: string | null }).role ?? null,
})
```

## 4. Mount the routes

Pass the add-ons you use. Keep your own routes (Better Auth's, webhooks) on the same router.

```ts
// convex/http.ts
import { httpRouter } from 'convex/server'
import { roleAdminCheck } from 'niway-admin-kit'
import { earlyAccessDefinition } from 'niway-admin-kit/early-access/definition'
import { featuresDefinition } from 'niway-admin-kit/features/definition'
import { waitlistDefinition } from 'niway-admin-kit/waitlist/definition'
import {
  convexHost,
  createConvexComponentStore,
  mountConvexHttpRoutes,
} from 'niway-admin-kit-convex'
import { components } from './_generated/api'
import { httpAction } from './_generated/server'
import { identity } from './identity'

const host = convexHost({
  store: createConvexComponentStore(components.adminKit),
  identity,
  // Read per request: Convex evaluates http.ts at deploy/codegen time without env vars.
  secret: () => process.env.ADMIN_KIT_SECRET!, // 32 characters or more
})

const http = httpRouter()
mountConvexHttpRoutes(http, {
  addons: [
    waitlistDefinition({ host }),
    earlyAccessDefinition({ host, features: ['new-editor'] }),
    featuresDefinition({ host, registry: { 'new-editor': { default: false } } }),
  ],
  runtime: { identity: host, admin: roleAdminCheck(), request: host.request, logger: host.logger },
  httpAction,
})
export default http
```

Set the secrets on the deployment:

```bash
npx convex env set ADMIN_KIT_SECRET "$(openssl rand -hex 32)"
npx convex env set ADMIN_KIT_TOKEN "$(openssl rand -hex 32)"   # only for the operator CLI
```

Pass `secret` as a function (`() => process.env.ADMIN_KIT_SECRET!`) rather than reading `process.env` at module load. Convex evaluates `convex/http.ts` during `convex codegen` and deploy analysis with no environment variables set, and Vitest's `vi.stubEnv` runs after imports.

## 5. Serve the panel

Two things connect the panel to the routes:

- **Same origin.** The routes send no CORS headers, so your app proxies `/api/admin-kit/*` to `https://<deployment>.convex.site`.
- **The Convex token.** An HTTP action identifies the caller from `Authorization: Bearer <token>`, not from your app's cookies. Add it in the client's `fetch`. The snippet the CLI prints leaves this out.

```tsx
import { AdminPanel } from 'niway-admin-kit/admin'
import { createAdminKitClient } from 'niway-admin-kit/client'
import 'niway-admin-kit/admin.css'
import { authClient } from './auth-client'

const client = createAdminKitClient({
  basePath: '/api/admin-kit',
  fetch: async (input, init) => {
    // Better Auth on Convex. With another provider, get its Convex token here.
    const { data } = await authClient.convex.token()
    const headers = new Headers(init?.headers)
    if (data?.token) headers.set('authorization', `Bearer ${data.token}`)
    return fetch(input, { ...init, headers })
  },
})

export function Admin() {
  return <AdminPanel client={client} />
}
```

On Cloudflare Workers with static assets, the proxy is a few lines:

```ts
// worker/index.ts
type Env = { ASSETS: Fetcher; CONVEX_SITE_URL: string }

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/admin-kit/')) return env.ASSETS.fetch(request)
    const target = new URL(url.pathname + url.search, env.CONVEX_SITE_URL)
    return fetch(new Request(target, request))
  },
}
```

```jsonc
// wrangler.jsonc
{
  "main": "worker/index.ts",
  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/admin-kit/*"]
  },
  "vars": { "CONVEX_SITE_URL": "https://<deployment>.convex.site" }
}
```

## Check it

```bash
bunx niway-admin-kit doctor --url https://<deployment>.convex.site
```

It checks both packages, the `app.use(adminKit)` line, that each add-on you installed with `add` is mounted in `convex/http.ts`, and that the admin endpoints answer 401 or 403 without a session. Then join the waitlist with a test email, approve it in the panel, and make sure a non-admin cannot open the panel.

## Extra fields

`additionalFields` on the waitlist and early access work with no schema change:

```ts
waitlistDefinition({ host, additionalFields: { company: { type: 'string' } } })
```

The component stores them in one record column, `extra`. You can filter and sort on them, but they have no index and no unique constraint, and their names cannot start with `$` or `_`. Table and column names are fixed by the component.

## People

The component has every table of [People](/people/) (experimental): invitations, tags, segments, notes, invite codes and account deletions. Before 1.6.0 it had invitations only. The CLI does not wire this add-on: pass `peopleDefinition` your `host` and a `UserDirectoryPort` over your users, turn on what you want, and add it to `addons`.

```ts
import { peopleDefinition } from 'niway-admin-kit/people/definition'
import { convexInviteCodeAtomic } from 'niway-admin-kit-convex'

export const people = peopleDefinition({
  host,
  directory, // your `UserDirectoryPort`
  tags: true,
  notes: true,
  inviteCodes: { atomic: convexInviteCodeAtomic(store) }, // the store you gave `convexHost`
})
```

`accountExport` and `accountDeletion` work too; [see what the directory must implement](/people/#export-or-delete-an-account).

Convex has no foreign keys, so nothing is removed when your app deletes an account by itself. Call this from that code, or the person's tags and the notes about them stay:

```ts
await people.api.purgeUser(ctx, { userId })
```

It removes the rows of People only. With `accountExport` or `accountDeletion` on, that includes the invitation the account accepted. Deleting from the panel already does it.

Banners, feedback and waitlist referrals have no tables in the component yet.

## Operate from the terminal

The [operator commands](/cli/#operate-from-the-terminal) work against the deployment:

```bash
export ADMIN_KIT_URL=https://<deployment>.convex.site
export ADMIN_KIT_BASE_PATH=/api/admin-kit
read -rs ADMIN_KIT_TOKEN && export ADMIN_KIT_TOKEN
bunx niway-admin-kit waitlist list --status pending
```

## Test it

```ts
import { convexTest } from 'convex-test'
import { register } from 'niway-admin-kit-convex/test'
import schema from './schema'

const t = convexTest(schema, import.meta.glob(['./**/*.{js,ts}', '!./**/*.test.ts']))
register(t)
```

- **Environment variables:** Because `secret`, `ADMIN_KIT_TOKEN` and `ADMIN_EMAILS` are read lazily per request, you can set them in tests with `vi.stubEnv(...)` even after `convex/http.ts` is imported.
- **`safeGetAuthUser` with `convex-test`:** If a test calls `t.withIdentity(...)` without a `sessionId` string, `@convex-dev/better-auth`'s `safeGetAuthUser(ctx)` throws a Convex argument validation error instead of returning `null`. Keep the `typeof authIdentity?.sessionId === 'string'` guard in `convex/identity.ts`, or test admin HTTP endpoints using `ADMIN_KIT_TOKEN` (via `Authorization: Bearer <token>`) when you do not want to seed a Better Auth session row.

## Before you rely on it

- **The component checks no access.** `components.adminKit.store.read` and `.write` cannot be called from a browser, only by your app. Never re-export them from a public `query`, `mutation` or `action`.
- Protect public routes, such as the waitlist join, with a captcha (Turnstile, for example) or a rate limit backed by shared storage. In-memory counters are not shared across Convex isolates.
- Lists, counts and pages are computed in memory over the rows an index selects, so Convex's per-function read limits bound how large a table can grow.
- The tests use `convex-test`, which does not enforce every production limit. Try it on a development deployment first.

## Without the component

`niway-admin-kit/adapters/convex` puts the same tables in **your** `convex/schema.ts`, for apps that do not want them isolated. It imports nothing from `convex`: you pass it your own `defineTable`, `v`, database and router.

| File                 | What you write                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `convex/schema.ts`   | `...defineConvexTables(models, { defineTable, v })` inside `defineSchema`                                                                        |
| `convex/adminKit.ts` | An `internalQuery` calling `kit.query`, and an `internalMutation` calling `kit.mutation`, where `kit` is `createConvexInternalStore({ models })` |
| `convex/http.ts`     | As above, with `createConvexBridgeStore({ refs: { query: internal.adminKit.read, mutation: internal.adminKit.write } })` as the store            |

Wrap the store only in `internal*` functions: a public one would let any client write to the kit's tables without the admin check.
