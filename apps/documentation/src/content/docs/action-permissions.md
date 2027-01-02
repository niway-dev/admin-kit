---
title: Action permissions
description: Choose what each of your existing roles may do in the admin panel and API, such as letting support invite users without letting them block anyone.
---

By default every admin may do everything. Add `permissions` to narrow that by role. For example, **"Support can invite users and view accounts."** Your users and their roles stay where they are: the kit reads `user.role` on each request and stores nothing about permissions.

## Configure

Pass the same map to every add-on you use:

```ts
import type { Permissions } from 'niway-admin-kit'

const access: { adminRoles: string[]; permissions: Permissions } = {
  // Who gets past the admin check at all.
  adminRoles: ['admin', 'support'],
  // What they may do once past it.
  permissions: {
    admin: ['*'],
    support: ['people.read', 'people.invite'],
  },
}

export const auth = betterAuth({
  plugins: [waitlist({ ...access }), people({ ...access })],
})
```

`support` now sees People with the invite button and no block or revoke controls, and does not see Waitlist. A direct request to block someone answers `403` and changes nothing.

On the Hono adapter, pass `permissions` to `createHonoAdapter`. On Convex, set `runtime.permissions`.

## Rules

- **No map, no change.** Without `permissions` everything works as before.
- **With a map, what is not listed is denied.** A role that is not in it may do nothing.
- **Roles add up.** With `role = 'support,billing'` the caller gets the grants of both.
- **The admin check still comes first.** A role in the map must also pass `adminRoles`, `isAdmin` or your [access policies](/access-policies/).
- **Changes apply on the next request.** Demote someone and their open panel is refused from then on.
- **Mistakes fail at startup:** an empty map, a role with no operations or an unknown operation throws.

## Operations

A single action and its bulk version share one operation.

| Add-on       | Operation                    | Allows                                   |
| ------------ | ---------------------------- | ---------------------------------------- |
| People       | `people.read`                | list accounts and invitations            |
|              | `people.invite`              | send invitations                         |
|              | `people.revoke`              | revoke invitations                       |
|              | `people.status`              | block, activate or deactivate an account |
|              | `people.export`              | export one account (`accountExport`)     |
|              | `people.delete`              | delete an account (`accountDeletion`)    |
|              | `people.tags`                | edit tags and saved segments (`tags`)    |
|              | `people.notes.read`          | read internal notes (`notes`)            |
|              | `people.notes.write`         | add notes, edit and delete your own      |
|              | `people.notes.moderate`      | delete anyone's note                     |
|              | `people.sessions.read`       | list active sessions (`sessions`)        |
|              | `people.sessions.revoke`     | end one session                          |
|              | `people.sessions.revoke-all` | end all of a person's sessions           |
|              | `people.invite-codes.read`   | list invite codes (`inviteCodes`)        |
|              | `people.invite-codes.create` | create invite codes                      |
|              | `people.invite-codes.revoke` | revoke invite codes                      |
| Waitlist     | `waitlist.read`              | list entries and counts                  |
|              | `waitlist.decide`            | approve and reject                       |
|              | `waitlist.retry`             | retry a failed hook                      |
| Early access | `early-access.read`          | list requests and counts                 |
|              | `early-access.decide`        | approve and reject                       |
|              | `early-access.grant`         | grant access directly                    |
|              | `early-access.revoke`        | revoke access                            |
|              | `early-access.retry`         | retry a failed hook                      |
| Features     | `features.read`              | list flags, counts and who has each one  |
|              | `features.configure`         | change a flag's mode and opt-in          |
|              | `features.grant`             | search people and grant them a flag      |
|              | `features.revoke`            | revoke a grant                           |
| Banners      | `banners.read`               | list announcements                       |
|              | `banners.edit`               | create and edit drafts                   |
|              | `banners.publish`            | publish, withdraw and archive            |
| Feedback     | `feedback.read`              | list submissions and counts              |
|              | `feedback.publish`           | publish and unpublish                    |
|              | `feedback.status`            | change the status of an idea             |

**Your own actions** are `<add-on>.action.<id>`, with `waitlist`, `early-access` or `people` as the add-on. An action with the id `gift-credits` on People is `people.action.gift-credits`.

Give a role the add-on's `read` operation along with any other one: the panel and the CLI need it to open that add-on.

Deleting accounts is not an operation: the kit deletes none, so that stays in your app.

## Machine tokens

`*` never applies to a [machine token](/providers/#machine-access-with-a-token). List what the token may do, under its own role:

```ts
const token = tokenIdentity({
  tokens: [{ name: 'ops-agent', token: process.env.ADMIN_KIT_TOKEN! }],
  request: (ctx) => ctx.request,
  role: 'ops-agent', // the default is 'admin'
})

const options = {
  adminRoles: ['admin', 'ops-agent'],
  permissions: {
    admin: ['*'],
    'ops-agent': ['waitlist.read', 'waitlist.decide'],
  } satisfies Permissions,
}
```

## Turning it off

Remove `permissions`. No table or column was added, so there is nothing to migrate or roll back.
