---
title: People
description: See the accounts your app already has in the admin panel, and invite people when you need to. Experimental.
---

Work with the accounts your app already has. Enable invitations when you need them.

:::caution[Experimental]
The names, options and responses of People may change in a minor release.
:::

People adds a section to the [admin panel](/admin-panel/) with your app's accounts. It keeps no
user table of its own: accounts stay where your auth system stores them.

## Install

The CLI does not add People yet, so install it by hand. Start from an app where
[Better Auth and the kit are set up](/getting-started/), then add `people()` from
`niway-admin-kit/people`:

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { people } from 'niway-admin-kit/people'

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: /* your adapter */,
  emailAndPassword: { enabled: true },
  plugins: [admin(), people()],
})
```

Then:

1. **Schema and migration.** Invitations are on by default and need one table,
   `peopleInvitation`. Generate the schema with `npx auth generate`, add it to the schema you pass
   to Better Auth, and migrate with your own tool. With `people({ invitations: false })` there is
   no new table.
2. **Admin.** Only an admin can open the section. By default that is a user whose `role` is
   `admin`, which the `admin()` plugin adds. `isAdmin`, `access` and `adminRoles` change the check.
3. **Panel.** Nothing to add: [`AdminPanel`](/admin-panel/) with `createAdminKitClient()` shows the
   People section once the backend has the plugin.

## What the directory does

| In the panel      | Behavior                                                                           |
| ----------------- | ---------------------------------------------------------------------------------- |
| List and search   | Newest first, searched by name or email                                            |
| Status            | `active` or `blocked`, with counts and a filter. An expired ban counts as active   |
| Block             | Needs the Better Auth `admin` plugin. Sets the ban and ends the account's sessions |
| Activate          | Lifts the block                                                                    |
| Inactive accounts | Only with a column of yours: `betterAuthUserDirectory({ inactive: { field } })`    |

An admin cannot block their own account.

You can also put your own data beside each account, such as a plan or usage. `enrich` is called once
per page with its users, and `actions` adds your own buttons on a person:

```ts
people({
  enrich: async (ctx, users) => plansByUserId(users.map((user) => user.id)),
})
```

Here `plansByUserId` is your function: it returns an object keyed by user id. The panel shows its
simple values as badges, and the `people` prop of `AdminPanel` renders them your way.

## Invitations

An invitation is a row with an email address and a status: `pending`, `accepted`, `revoked` or
`expired`. **The kit sends no mail.** Deliver the invitation from the `onInvite` hook:

```ts
import { people } from 'niway-admin-kit/people'
import { resendEmail } from 'niway-admin-kit/providers/email'

people({
  email: resendEmail({
    apiKey: process.env.RESEND_API_KEY!,
    defaultFrom: process.env.AUTH_EMAIL_FROM!,
  }),
  invitations: { signUpUrl: 'https://app.example.com/sign-up', expiresInDays: 14 },
  hooks: {
    onInvite: async ({ invitation, signUpUrl }, ctx) => {
      await ctx.email!.send({
        to: invitation.email,
        subject: 'You are invited',
        text: `Create your account: ${signUpUrl}`,
      })
    },
  },
})
```

Without `onInvite`, inviting only saves the invitation: send the sign-up link yourself. The
panel can copy it when `invitations.signUpUrl` is set. When the hook fails, the invitation is saved and the panel says it was not sent. An
address with a pending invitation is skipped, so revoke it and invite it again to resend.

When an account is created with an invited address, its invitation becomes `accepted`.

### Limit sign-up to invited people

Installing People does not restrict sign-up. `mode: 'invite-only'` only changes what the panel
says. **Your app has to refuse the others**, and `isInvited(email)` tells it who is invited. This
example covers email and password sign-up:

```ts
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { admin } from 'better-auth/plugins'
import { people } from 'niway-admin-kit/people'

const members = people({ invitations: { mode: 'invite-only' } })

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: /* your adapter */,
  emailAndPassword: { enabled: true },
  plugins: [admin(), members],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-up/email') return
      if (typeof ctx.body?.email !== 'string' || !(await members.isInvited(ctx.body.email))) {
        throw new APIError('FORBIDDEN', { message: 'Sign-up is by invitation' })
      }
    }),
  },
})
```

The check applies to you too. Create your first admin before you add it, or create the account
from a server script with `auth.api.createUser`, which does not go through `/sign-up/email`.

Social sign-in, magic links and any other way your app creates accounts need their own check. Turn
on email verification if an invitation must prove that the person owns the address.

To leave invitations out, pass `invitations: false`: there is no table, no invitation route and no
invite button.

## Read-only directory

Without the `admin()` plugin, or with `betterAuthUserDirectory({ allowStatusUpdate: false })`, the
panel lists and searches accounts but cannot change their status:

```ts
import { betterAuthUserDirectory, people } from 'niway-admin-kit/people'

people({ directory: betterAuthUserDirectory({ allowStatusUpdate: false }) })
```

Read-only covers account status only. Invitations and your own `actions` still work.

`allowStatusUpdate: true` allows status changes without the `admin()` plugin, when your own code
enforces the `banned` column.

## Without Better Auth

`niway-admin-kit/people/definition` (experimental) is the same add-on over your own
`UserDirectoryPort`. [Providers](/providers/) shows how a host mounts a definition.
