---
title: Early access
description: The early-access add-on - named features, the typed flag, endpoints, lifecycle, hooks and backend customization.
---

Early access lets signed-in users ask for a named feature (an alpha, a beta) and lets an admin
decide. It is a Better Auth server plugin: one model in your own database, endpoints under
`/api/auth/early-access/*`, and a typed flag your app checks. It reuses the same lifecycle, admin
check, schema mapping and actions as the [waitlist](/waitlist/). Percentage rollouts and A/B tests
are out of scope, and so are anonymous requests (use the waitlist for those).

This add-on needs the signed-in user of your app. To run the kit apart from your app, read [Where the data lives](/where-data-lives/) first.

## Install

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { earlyAccess } from 'niway-admin-kit/early-access'

export const earlyAccessPlugin = earlyAccess({ features: ['cloud-beta', 'alpha'] })

export const auth = betterAuth({
  // ...
  plugins: [admin(), earlyAccessPlugin],
})
```

Then generate the schema with the Better Auth CLI (`npx auth generate`, or `npx auth migrate`).
The model references `user`, so install it in an app that has sign-in. `admin()` is only needed for
the default admin check.

Browser side:

```ts
import { createAuthClient } from 'better-auth/react'
import { earlyAccessClient } from 'niway-admin-kit/client'

export const authClient = createAuthClient({ plugins: [earlyAccessClient()] })
await authClient.earlyAccess.request({ feature: 'alpha', note: 'I run the beta program' })
```

## The typed flag

`features` is the only list of names. Anything else is a type error, and a `400` over HTTP.

```ts
// Server: reads the database on every call, so approve, revoke and grant show up immediately.
if (await earlyAccessPlugin.hasEarlyAccess(session.user.id, 'cloud-beta')) {
  // ...
}
await earlyAccessPlugin.hasEarlyAccess(session.user.id, 'beta') // type error
```

`hasEarlyAccess` resolves once Better Auth has initialized, and rejects for an unknown feature name.
It is `true` only while the person's entry for that feature is `approved`.

```tsx
// Client: typed from the same plugin. Import the type only, never the server module's code.
import { createUseEarlyAccess } from 'niway-admin-kit/react'
import type { earlyAccessPlugin } from '../server/auth'

export const useEarlyAccess = createUseEarlyAccess<typeof earlyAccessPlugin>()

function Editor() {
  const { hasAccess, loading, status, request } = useEarlyAccess('cloud-beta')
  if (loading) return null
  return hasAccess ? <NewEditor /> : <button onClick={request}>Ask for access</button>
}
```

The hook reads the client of the nearest `AdminKitProvider`, or takes `{ client }`. `status` is
`none`, `pending`, `approved`, `rejected`, `revoked`, or `unavailable` when there is no client, the
add-on is not installed or nobody is signed in. All of those mean no access. Hiding UI is a
convenience; protect the real thing on the server with `hasEarlyAccess`.

## Lifecycle

```
pending  -> approved | rejected
approved -> revoked
grant:  pending | rejected | revoked | (no entry) -> approved
```

- A person has one entry per feature. Asking again, even concurrently, returns the existing entry
  and fires nothing. A rejected or revoked person cannot ask again; an admin can `grant` access.
- Only a `pending` entry can be approved or rejected, and only an `approved` one can be revoked.
  Any other attempt is a `409`.
- `grant` adds someone directly by `userId` or `email`, with or without a prior request. Granting
  someone who is already approved changes nothing (`changed: false`).
- `autoApprove: true` approves every request as it arrives. Pass a function to decide per user and
  feature: `autoApprove: ({ user, feature }) => user.emailVerified && user.email.endsWith('@niway.dev')`.
  A rule that throws is logged and the request stays `pending`.
- Auto-approval only applies to a user whose email is **verified**. Anyone can sign up with an
  address on your domain, so an email check is only meaningful after verification. For an
  unverified user the rule is not called and the request waits for an admin. Configure Better
  Auth's email verification, or use `requireVerifiedEmail: false` only if every account's email is
  trusted some other way.

## Endpoints

| Route                           | Who   | What                                                    |
| ------------------------------- | ----- | ------------------------------------------------------- |
| `POST /early-access/request`    | user  | `{ feature, note?, ...additionalFields }`, idempotent   |
| `GET /early-access/status`      | user  | `?feature=`, answers `none` when the person never asked |
| `GET /early-access/config`      | admin | Features, statuses, fields, actions and `maxBatchSize`  |
| `GET /early-access/list`        | admin | Filter by status, feature, user or `hookStatus`         |
| `GET /early-access/stats`       | admin | Totals per status                                       |
| `POST /early-access/approve`    | admin | `{ id }`                                                |
| `POST /early-access/reject`     | admin | `{ id }`                                                |
| `POST /early-access/revoke`     | admin | `{ id }`                                                |
| `POST /early-access/grant`      | admin | `{ feature, userId or email, note? }`                   |
| `POST /early-access/bulk-*`     | admin | `bulk-approve`, `bulk-reject`, `bulk-revoke`: `{ ids }` |
| `POST /early-access/bulk-grant` | admin | `{ feature, userIds, note?, ...additionalFields }`      |
| `POST /early-access/run-action` | admin | `{ actionId, ids }`                                     |
| `POST /early-access/retry-hook` | admin | `{ ids }`: runs each entry's failed latest hook again   |

`bulk-grant` runs `grant` once per account, so hooks fire once for each one it approves. It answers
`granted`, `skipped` (already approved) or `failed` per `userId`, and needs `early-access.grant`.

Requests that take `ids` or `userIds` carry at most `maxBatchSize` of them (default 100, from 1 to 500,
`earlyAccess({ maxBatchSize })`); the panel splits a larger selection. See the waitlist's
[endpoints](/waitlist/#endpoints) for the details.

User endpoints answer `401` without a session. Admin endpoints answer `401` without a session and
`403` for a signed-in non-admin; by default an admin is a user listed in the `admin` plugin's
`adminUserIds`, or whose `role` contains one of `adminRoles` (the kit option, else the `admin`
plugin's, else `admin`), read fresh from the user row on every request. Change the roles with
`adminRoles`, replace the rule with `isAdmin: ({ user }) => ...`, or pass an `access` policy chain
(see [access policies](/access-policies/)). Each listed entry carries a `user` with the account's
id, email and name.

`request` and `status` are rate limited per IP through Better Auth's limiter: 10 and 60 requests a
minute by default. Override with `earlyAccess({ rateLimit: { request: { max: 20 } } })`, or
`rateLimit: false` to leave them to Better Auth's global limit. The limiter only runs when the host
enables it; see the [production checklist](/production-checklist/#6-rate-limiting).

## Customize in the backend

```ts
earlyAccess({
  features: ['cloud-beta', 'alpha'],
  autoApprove: false,

  // Rename the table and columns. The API shape does not change.
  schema: { earlyAccess: { modelName: 'feature_access', fields: { feature: 'feature_name' } } },

  // Extra typed fields: validated on request, stored, passed to hooks, listed in the panel.
  additionalFields: {
    plan: { type: ['free', 'pro'], required: true },
    orgId: { type: 'string', references: { model: 'organization' } },
  },

  hooks: {
    onRequest: ({ entry, user }) => {},
    onApprove: ({ entry, actor }) => enableFeature(entry.userId, entry.feature),
    onReject: ({ entry, actor }) => {},
    onRevoke: ({ entry, actor }) => disableFeature(entry.userId, entry.feature),
  },

  // Rendered by the panel as buttons. `bulk` allows a multi-selection.
  actions: [{ id: 'send-note', label: 'Send note', bulk: true, handler: (entry) => {} }],
})
```

The model is `earlyAccess { id, userId, feature, status, note, requestKey, ...additionalFields,
createdAt, decidedAt }`. `userId` references `user` and deletes the entry with the account.
`requestKey` (`userId:feature`) is kit-owned and unique; it is what makes a request idempotent
under concurrency, because Better Auth schemas have no composite unique index. Extra fields cannot
reuse the kit's names (nor `email`).

`references` on an extra field defaults to `onDelete: 'set null'` when optional and `cascade` when
required. A required field with `set null` is rejected when the plugin is created (the column is
NOT NULL). A model cannot reference the same host model twice, and `user` is taken by `userId`:
Better Auth's Prisma generator writes no relation name, so two references would produce an invalid
schema. Store the id as a plain field instead.

### Server-only fields and `ctx.patch()`

A field declared `input: false` is server-only: `POST /early-access/request` answers `400` when a
user sends it, while the admin `grant` endpoint may set it. Hooks and admin actions write it back
with `ctx.patch(values)`, which accepts only declared `additionalFields` and validates each value.
A server-only field cannot be `required`. The [waitlist page](/waitlist/#server-only-fields-and-ctxpatch)
has the full rules and an example.

### Table names and indexes

The model key is `earlyAccess`. The physical table name depends on the generator:

| Generator                                        | Table name     |
| ------------------------------------------------ | -------------- |
| `npx auth generate` for Drizzle and for Prisma   | `early_access` |
| `npx auth migrate` (Kysely) and the test harness | `earlyAccess`  |
| `schema.earlyAccess.modelName`                   | your own name  |

The plugin declares indexes for what the panel filters and sorts by: `(status, createdAt)`,
`userId`, `feature`, `createdAt` and `decidedAt` (plus the unique `requestKey`). They are part of
the generated schema; copy them if you maintain the schema by hand. `stats` runs one indexed
`COUNT` per status in parallel, because Better Auth's adapter has no grouped query.

### Hooks

- `onApprove` fires for an admin approval, for a `grant` that changes an entry, and for an
  auto-approved request (`actor` is then `null`). `onRequest` also fires for an auto-approved
  request, before `onApprove`.
- Each hook fires **once** per transition, even when two admins decide the same entry at once: the
  status check is part of the database update.
- A hook runs after the transition is saved. If it throws, the error is logged, the transition
  stays, and the outcome is recorded on the entry. Single decisions and `grant` answer
  `hookError`, bulk decisions list `hookFailures`, and an operator can retry from the panel or with
  `POST /early-access/retry-hook`. The rules are the waitlist's: see
  [Failed hooks and retry](/waitlist/#failed-hooks-and-retry).
- A retry runs only while the entry is still in the status its hook announced: a failed
  `onApprove` cannot be retried once the entry is revoked. `onRequest` is retryable in any status.
- `event.id` is `early-access:<entryId>:<hook>:<time in ms>`, where the time is `createdAt` for
  `onRequest` and `decidedAt` for the others. An entry can be approved, revoked and granted
  again; each approval is a new occurrence with a new `event.id`, so an email provider does not
  drop the second invite as a duplicate.
- On a retry, `actor` is the admin who retried (an auto-approval's first run had `null`), and a
  retried `onRequest` reads the user row again: `id`, `email`, `name`, `emailVerified`.
- When an auto-approved request's `onRequest` fails, a successful `onApprove` does not hide that
  failure from the panel.
