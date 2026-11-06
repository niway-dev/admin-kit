---
title: Waitlist
description: The waitlist add-on - model, endpoints, lifecycle, hooks and backend customization.
---

The waitlist is a Better Auth server plugin. It adds one model to your own database, a set of
endpoints under `/api/auth/waitlist/*`, and a trigger that completes an entry when the person
signs up. Everything is customized in the backend; the panel renders what the backend declares.

## Install

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { waitlist } from '@niway/admin-kit/waitlist'

export const auth = betterAuth({
  // ...
  plugins: [admin(), waitlist()],
})
```

Then generate the schema with the Better Auth CLI (`npx auth generate`, or `npx auth migrate`).
The CLI honors the custom names below. `admin()` is only needed for the default admin check.

Browser side:

```ts
import { createAuthClient } from 'better-auth/react'
import { waitlistClient } from '@niway/admin-kit/client'

export const authClient = createAuthClient({ plugins: [waitlistClient()] })
await authClient.waitlist.join({ email: 'ada@example.com', source: 'landing' })
```

## Lifecycle

```
pending -> approved | rejected
approved -> completed
```

- Only a `pending` entry can be approved or rejected. Deciding an entry twice is a `409`.
- An entry completes when a user signs up with the same email **and** the entry is `approved`.
  The entry then stores the user's id and `onComplete` fires.
- If the person signs up while still `pending` or `rejected`, the entry links to the user but its
  status does not change and no hook fires.

## Endpoints

| Route                         | Who    | What                                                       |
| ----------------------------- | ------ | ---------------------------------------------------------- |
| `POST /waitlist/join`         | public | Idempotent per normalized email. Returns status + position |
| `GET /waitlist/status?email=` | public | Status and position, or `404` if not on the list           |
| `GET /waitlist/fields`        | public | Labels and types of `additionalFields`, for the join form  |
| `GET /waitlist/config`        | admin  | Declared fields and actions, for the panel                 |
| `GET /waitlist/list`          | admin  | Filter, search, sort and paginate                          |
| `GET /waitlist/stats`         | admin  | Totals per status                                          |
| `POST /waitlist/approve`      | admin  | `{ id }`                                                   |
| `POST /waitlist/reject`       | admin  | `{ id }`                                                   |
| `POST /waitlist/bulk-approve` | admin  | `{ ids }`, reports `updated`, `skipped`, `notFound`        |
| `POST /waitlist/bulk-reject`  | admin  | `{ ids }`                                                  |
| `POST /waitlist/run-action`   | admin  | `{ actionId, ids }`                                        |

Admin endpoints answer `401` without a session and `403` for a signed-in non-admin. By default an
admin is a user whose `role` contains `admin` (the Better Auth `admin` plugin). Change the roles
with `adminRoles`, or replace the rule with `isAdmin: ({ user }) => ...`.

## Customize in the backend

```ts
waitlist({
  // Rename the table and columns. The API shape does not change.
  schema: { waitlistEntry: { modelName: 'early_list', fields: { email: 'email_address' } } },

  // Extra typed fields: validated on join, stored, passed to hooks, listed in the panel.
  additionalFields: {
    plan: { type: ['free', 'pro'], required: true },
    company: { type: 'string', label: 'Company' },
    orgId: { type: 'string', references: { model: 'organization' } },
  },

  hooks: {
    onJoin: ({ entry }) => {},
    onApprove: ({ entry, actor }) => sendInvite(entry.email),
    onReject: ({ entry, actor }) => {},
    onComplete: ({ entry, user }) => {},
  },

  // Rendered by the panel as buttons. `bulk` allows a multi-selection.
  actions: [{ id: 'send-reminder', label: 'Send reminder', bulk: true, handler: (entry) => {} }],
})
```

Field types are `string`, `number`, `boolean`, `date`, or a list of strings for an enum.
`references` points a field at a host model id. The default `onDelete` is `set null` for an
optional field and `cascade` for a required one. A required field with `onDelete: 'set null'` is
rejected when the plugin is created, because a NOT NULL column cannot be nulled. A model cannot
reference the same host model twice, and `user` is already taken by `userId`: Better Auth's Prisma
generator writes no relation name, so two references would produce an invalid schema. Store the
id as a plain field instead.

### Table names and indexes

The model key is `waitlistEntry`. The physical table name depends on the generator:

| Generator                                        | Table name       |
| ------------------------------------------------ | ---------------- |
| `npx auth generate` for Drizzle and for Prisma   | `waitlist_entry` |
| `npx auth migrate` (Kysely) and the test harness | `waitlistEntry`  |
| `schema.waitlistEntry.modelName`                 | your own name    |

The plugin declares indexes for what the panel filters and sorts by: `(status, position)`,
`position`, `source`, `locale`, `userId`, `createdAt` and `decidedAt` (plus the unique `email`).
They are part of the generated schema. If you maintain the schema by hand, copy them from the
generated output. `stats` runs one indexed `COUNT` per status in parallel, because Better Auth's
adapter has no grouped query.

### Hooks

- Each hook fires **once** per transition, even when two admins decide the same entry at once: the
  status check is part of the database update.
- A hook runs after the transition is saved. If it throws, the error is logged and the transition
  stays. The kit never retries a hook, so make the side effect (sending email) safe to repeat or
  queue it.
- Email sending is the host's job; the kit has no mailer.

## Anti-abuse

- **Honeypot:** a hidden form field (`website` by default, `honeypotField` to rename). A request
  that fills it gets a normal-looking success, and nothing is stored or fired.
- **Rate limit:** `/waitlist/join` allows 5 requests per minute per IP and `/waitlist/status` 30.
  Change them with `rateLimit: { join: { window, max } }`, or turn them off with `rateLimit: false`.
  Better Auth's limiter only runs when the host enables it (`rateLimit: { enabled: true }`, on by
  default in production).
- **Email normalization:** trimmed and lowercased. `+tags` and dots are kept on purpose.

`position` is the order people joined (max position + 1). Two simultaneous joins can get the same
number, so treat it as informational, not as a unique key.
