# niway-admin-kit-convex

[niway-admin-kit](https://www.npmjs.com/package/niway-admin-kit) as a
[Convex component](https://docs.convex.dev/components): the kit's tables and
store live in their own namespace, outside your app's schema. The add-ons, your
hooks and your auth stay in your app.

## Install

```bash
npm install niway-admin-kit niway-admin-kit-convex convex
```

Use the same version of `niway-admin-kit` and `niway-admin-kit-convex`.

## Install the component

```ts
// convex/convex.config.ts
import { defineApp } from 'convex/server'
import adminKit from 'niway-admin-kit-convex/convex.config.js'

const app = defineApp()
app.use(adminKit)
export default app
```

## Mount the routes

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
  secret: process.env.ADMIN_KIT_SECRET!, // 32 characters or more
})

const waitlist = waitlistDefinition({ host })

const http = httpRouter()
mountConvexHttpRoutes(http, {
  addons: [waitlist],
  runtime: { identity: host, admin: roleAdminCheck(), request: host.request, logger: host.logger },
  httpAction,
})
export default http
```

`convexIdentity` is the same one the `niway-admin-kit/adapters/convex` adapter
uses: you tell it how to read the signed-in user and how to find one by id or
email.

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

## Testing

```ts
import { convexTest } from 'convex-test'
import { register } from 'niway-admin-kit-convex/test'
import schema from './schema'

const t = convexTest(schema, import.meta.glob(['./**/*.{js,ts}', '!./**/*.test.ts']))
register(t)
```
