# niway-admin-kit-convex

[niway-admin-kit](https://www.npmjs.com/package/niway-admin-kit) as a
[Convex component](https://docs.convex.dev/components), installed as `adminKit`:
the tables for Waitlist, Early Access, Feature Flags and People (with tags, notes,
invite codes and account deletion) live in their own namespace, outside your
app's schema. The routes, your hooks, your auth and the admin check stay in your
app, and the panel is `<AdminPanel />` from `niway-admin-kit`. Experimental.

Full guide: https://admin-kit.niway.dev/convex/

## Install

```bash
bun add niway-admin-kit niway-admin-kit-convex
```

Use the same version of both packages. `convex` 1.24 or later is a peer dependency.

## 1. Register the component

```ts
// convex/convex.config.ts
import { defineApp } from 'convex/server'
import adminKit from 'niway-admin-kit-convex/convex.config'

const app = defineApp()
app.use(adminKit)
export default app
```

## 2. Mount the routes

```ts
// convex/http.ts
import { httpRouter } from 'convex/server'
import { roleAdminCheck } from 'niway-admin-kit'
import { waitlistDefinition } from 'niway-admin-kit/waitlist/definition'
import {
  convexHost,
  createConvexComponentStore,
  mountConvexHttpRoutes,
} from 'niway-admin-kit-convex'
import { components } from './_generated/api'
import { httpAction } from './_generated/server'
import { identity } from './identity' // your `convexIdentity(...)`

const host = convexHost({
  store: createConvexComponentStore(components.adminKit),
  identity,
  // Read per request: Convex evaluates http.ts at deploy/codegen time without env vars.
  secret: () => process.env.ADMIN_KIT_SECRET!, // 32 characters or more
})

const http = httpRouter()
mountConvexHttpRoutes(http, {
  addons: [waitlistDefinition({ host })],
  runtime: { identity: host, admin: roleAdminCheck(), request: host.request, logger: host.logger },
  httpAction,
})
export default http
```

`convexIdentity` is yours: it says how to read the signed-in user and their role,
from `ctx.auth.getUserIdentity()` or from
[`@convex-dev/better-auth`](https://github.com/get-convex/better-auth). The
component includes an isolated `adminRole` table (`withAdminRoles` and
`createAdminRoles`) so internal ops roles never collide with your app's
workspace roles and need no Better Auth local install. The guide covers
[all options](https://admin-kit.niway.dev/convex/#3-say-who-is-calling), plus
lazy `process.env` reads and guarding `safeGetAuthUser` in `convex-test`.

## 3. Show the panel

```tsx
import { AdminPanel } from 'niway-admin-kit/admin'
import { createAdminKitClient } from 'niway-admin-kit/client'
import 'niway-admin-kit/admin.css'

const client = createAdminKitClient({
  basePath: '/api/admin-kit',
  fetch: async (input, init) => {
    const headers = new Headers(init?.headers)
    const token = await getConvexToken() // from your auth client
    if (token) headers.set('authorization', `Bearer ${token}`)
    return fetch(input, { ...init, headers })
  },
})

export const Admin = () => <AdminPanel client={client} />
```

The routes send no CORS headers, so proxy `/api/admin-kit/*` from your app (a
[Cloudflare Worker](https://admin-kit.niway.dev/convex/#5-serve-the-panel), for
example) to `https://<deployment>.convex.site`.

## Security

The component checks no access. Its `store.read` and `store.write` functions
are callable only by the app that installs it, never by a browser, so **do not
re-export them from a public `query`, `mutation` or `action`**. The admin gate
is on the routes `mountConvexHttpRoutes` serves.

## Extra fields

Fields you declare with `additionalFields` on the waitlist or early access are
stored in one record column, `extra`. The store filters and sorts them like any
other field, but they have no index. Their names cannot start with `$` or `_`,
which Convex refuses as record keys.

## People

Every People option works on the component. Invite codes need
`inviteCodes: { atomic: convexInviteCodeAtomic(store) }`. Convex has no foreign keys,
so call `people.api.purgeUser(ctx, { userId })` where your app deletes an account.
[More in the guide](https://admin-kit.niway.dev/convex/#people).

## Testing

```ts
import { convexTest } from 'convex-test'
import { register } from 'niway-admin-kit-convex/test'
import schema from './schema'

const t = convexTest(schema, import.meta.glob(['./**/*.{js,ts}', '!./**/*.test.ts']))
register(t)
```

License: Apache-2.0.
