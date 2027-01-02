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
| Activate          | Lifts the block and clears its reason and end date                                 |
| Inactive accounts | Only with a column of yours: `betterAuthUserDirectory({ inactive: { field } })`    |

An admin cannot block their own account.

## Block for a while

Blocking asks for an optional reason (up to 500 characters) and for how long: until you unblock
them, 1 hour, 24 hours, 7 days, or a date and time in your own time zone. Before you confirm, the
dialog shows when the block ends and says that every current session of the person ends now.

- The block stops applying at that instant. No job runs: the next sign-in works, and Better Auth
  clears the ban then.
- The account's drawer shows when the block ends and why. Only a caller who may change a status
  (`people.status` with [action permissions](/action-permissions/)) receives the reason.
- End dates need the Better Auth `admin` plugin. With `allowStatusUpdate: true` alone, a block
  lasts until someone lifts it.
- If the sessions could not be ended, the block stays and the panel says so. Block again to retry.

From your own code, send an ISO instant with a time zone to the typed client:

```ts
import { createAdminKitClient } from 'niway-admin-kit/client'

await createAdminKitClient().people!.setStatus({
  userId,
  status: 'blocked',
  reason: 'Chargeback',
  expiresAt: '2027-03-02T15:00:00Z',
})
```

A past instant, or an end on any status but `blocked`, is refused. The `onStatusChange` hook
receives `expiresAt` as a date, or `null`.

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

## Tags and segments

Opt in, then add the three tables with your usual migration step (`auth generate`, then your ORM's
migration):

```ts
people({ tags: true })
```

- **Tag** people from the list: select them, then **Add tags** or **Remove tags**. **Manage tags**
  creates, renames and deletes tags and saved segments.
- **Filter** by up to 10 tags, together with status and search. A person must have all of them.
- **Save segment** keeps the current status, search and tags under a name.
- **Grant early access** to the selected people, or to all matches of the filter. It needs
  [Early access](/early-access/). The list of people is read when the dialog opens: people who match
  later are not added, and removing a tag does not revoke access. People who already had access are
  skipped, and each failure is listed. A feature with required fields asks for them.

Limits: 200 tags, 100 segments and 1000 people per filtered audience. Past 1000 the panel says the
results are incomplete and refuses to grant to all of them.

Everything here needs `people.read` to view and `people.tags` to change
([action permissions](/action-permissions/)). Granting needs `early-access.grant`.

To check membership from your app, for a banner or an announcement, call the plugin on your server.
It answers `false` for an unknown segment or a person it cannot read:

```ts
const plugin = people({ tags: true })
// ...mount `plugin` in betterAuth(), then:
await plugin.isInSegment(userId, segmentId)
```

The routes are `GET /people/tags`, `GET /people/segments`, `GET /people/segments/targets`,
`POST /people/tags/{create,rename,delete,assign,unassign}` and
`POST /people/segments/{create,update,delete}`.

To roll back, remove `tags: true` and drop `peopleUserTag`, `peopleSegment` and `peopleTag`. Early
access already granted stays until you revoke it.

## Internal notes

Opt in, then add the `peopleNote` table with your usual migration step (`auth generate`, then your
ORM's migration):

```ts
people({ notes: true })
```

A person's drawer gets a **Notes** tab: **Add internal note**, with the author and time on each one.
A note is plain text of up to 4000 characters.

| To                     | A role needs                                                   |
| ---------------------- | -------------------------------------------------------------- |
| read notes             | `people.read` and `people.notes.read`                          |
| add one, edit your own | also `people.notes.write`                                      |
| delete your own        | also `people.notes.write`                                      |
| delete someone else's  | `people.read`, `people.notes.read` and `people.notes.moderate` |

Nobody edits another person's note. Without a [`permissions` map](/action-permissions/), every admin
can do all four, and a role with `'*'` can too.

Notes are served only by their own routes: `GET /people/notes` and
`POST /people/notes/{create,update,delete}`. The body is not part of the account, its activity
history or an export. The person the note is about never reads it through the kit. The text is stored
as written in your database, so do not put passwords or card numbers in it.

- A note stays when its author's account is deleted, and shows **Author unavailable**.
- Deleting the account a note is about deletes the note.
- Editing or deleting a note that someone else changed answers 409 `NOTE_CONFLICT`; the panel shows
  the new text.

To roll back, remove `notes: true` and drop `peopleNote`. The notes are lost with the table.

## Active sessions

End one device's session without blocking the account. Opt in; there is no table and no migration:

```ts
people({ sessions: true })
```

A person's drawer gets a **Sessions** tab. Each session shows a device label such as
"Chrome · macOS", when it started and when it expires. Your own session is marked **This session**.
**End session** ends one; **End all sessions** ends every one. Both ask you to confirm the account,
and warn you when you are about to sign yourself out. The person can sign in again.

| To               | A role needs                                   |
| ---------------- | ---------------------------------------------- |
| see sessions     | `people.read` and `people.sessions.read`       |
| end one session  | `people.read` and `people.sessions.revoke`     |
| end all sessions | `people.read` and `people.sessions.revoke-all` |

Without a [`permissions` map](/action-permissions/), every admin can do all three. The routes are
`GET /people/sessions`, `POST /people/sessions/revoke` and `POST /people/sessions/revoke-all`.

- The browser never receives a session token, IP address, user agent or cookie.
- Up to 50 sessions are listed, newest first. The panel says when there are more, and **End all
  sessions** ends those too.
- Sessions are ended where Better Auth keeps them, `secondaryStorage` included.
- With Better Auth's `session.cookieCache`, a route of your app that reads the session may accept an
  ended one until the cached cookie expires. The panel says for how long. The kit's own admin checks
  do not use that cache.

With your own `UserDirectoryPort`, implement any of `listUserSessions`, `revokeUserSession` and
`revokeAllUserSessions`. The panel offers only what you implement. Implement them with your auth
system's own revocation: deleting rows from a session table can leave a cached session signed in.

To roll back, remove `sessions: true`.

## Invite codes

A sign-up link that works a set number of times. Experimental and opt-in:

```ts
export const members = people({
  inviteCodes: true, // or { holdSeconds: 900, signUpUrl: 'https://app.example.com/sign-up' }
})
```

It adds the `peopleInviteCode` table: run your Better Auth migration. An admin gets **Create invite
code** with **Maximum uses** (1 to 500), **Expires** and an optional label. The code and its link
(`signUpUrl?invite=<code>`) are shown once; only a digest is stored. The list shows uses made, uses
left and uses held by sign-ups under way, and **Revoke code** stops a code.

| To            | A role needs                                   |
| ------------- | ---------------------------------------------- |
| see the codes | `people.read` and `people.invite-codes.read`   |
| create one    | `people.read` and `people.invite-codes.create` |
| revoke one    | `people.read` and `people.invite-codes.revoke` |

### Redeem a code in your sign-up

**The kit grants nothing and intercepts no sign-up.** Your server reserves a use, does its work,
commits, and only then gives access. Put this where you already know who the person is, for example
after they confirm their email:

```ts
async function redeem(code: string, account: { id: string; emailVerified: boolean }) {
  if (!account.emailVerified) return false
  // `requestId` and `subject` must be the same on every retry of this sign-up.
  const claim = { code, requestId: `redeem:${account.id}`, subject: account.id }

  if (!(await members.inviteCodes.reserve(claim)).ok) return false
  try {
    await prepareWorkspace(account.id) // yours, safe to run twice
  } catch (error) {
    await members.inviteCodes.release(claim)
    throw error
  }
  if (!(await members.inviteCodes.commit(claim)).ok) return false
  await grantAccess(account.id) // yours, safe to run twice
  return true
}
```

Answer `false` with one sentence, such as "This invitation is unavailable": it does not say whether
the code exists, expired or is full. Rate-limit the route that takes the code, as any sign-up route.

- `subject` is an identity you verified: your account id, a provider's subject, or an address you
  have just proven. Never an address someone only typed, or one that can be reassigned. It is compared
  exactly, so pass one canonical form.
- One person holds one claim per code. Another `requestId` for them is refused until the hold ends.
- `holdExpiresAt` from `reserve` is the deadline to `commit`. Retrying `reserve` does not move it.

### When something fails

| What happened                         | What to do                                       |
| ------------------------------------- | ------------------------------------------------ |
| your sign-up work threw               | `release`; the use returns at once               |
| your process died before `commit`     | retry the same claim, or let the hold end        |
| `commit` answered nothing             | retry it: a commit already made stays `ok`       |
| `commit` answered `ok: false`         | grant nothing; the hold ended or the code closed |
| `grantAccess` threw after `commit`    | run `redeem` again with the same claim           |
| a call threw `INVITE_CODE_BUSY` (409) | retry it                                         |

A committed use is never given back, even if you later delete the account.

When many sign-ups hit one code at once, `reserve` and `commit` (and `release`) can throw
`INVITE_CODE_BUSY` instead of answering. It is not a refusal and nothing was written: retry the same
claim after a short pause, and do not show "This invitation is unavailable" for it.

### Which databases qualify

The cap needs one atomic "write only if unchanged". Invite codes turn on with Better Auth's Kysely
(the built-in SQLite, PostgreSQL, MySQL, MSSQL and D1), Drizzle, MongoDB and memory adapters. With
Prisma or another adapter they stay off, with a startup warning, until you pass your own write:

```ts
people({
  inviteCodes: {
    atomic: {
      // Must change the row only if `version` still matches, in one database statement.
      async compareAndSet(_ctx, { id, version, values }) {
        const { count } = await prisma.peopleInviteCode.updateMany({
          where: { id, version },
          data: { ...values, version: version + 1 },
        })
        return count === 1
      },
    },
  },
})
```

The memory adapter holds the cap inside one process only. Without Better Auth, pass the same
`atomic` and call `definition.service.inviteCodes.reserve(ctx, claim)`. On Convex, the component
package has [that write ready](/convex/#people).

To roll back, remove `inviteCodes` and drop `peopleInviteCode`. Accounts are not touched.

## Export or delete an account

Answer an account request from a person's drawer. Both are off by default, experimental, and separate:

```ts
import { betterAuthUserDirectory, people, recentSignIn } from 'niway-admin-kit/people'

people({
  directory: betterAuthUserDirectory({ allowDelete: true, exportFields: ['locale'] }),
  accountExport: true,
  accountDeletion: {
    confirm: recentSignIn(), // this admin signed in at most 10 minutes ago
    protect: (ctx, user) => user.email === 'owner@example.com',
  },
})
```

| To                | A role needs                                                   |
| ----------------- | -------------------------------------------------------------- |
| export an account | `people.read`, `people.export` and `<add-on>.read` of each one |
| delete an account | `people.read` and `people.delete`                              |

Run your Better Auth migration before turning either on: `accountDeletion` adds `peopleDeletion`,
and with invitations both add `acceptedUserId` to `peopleInvitation`.

### What an export holds

Profile, sign-in methods and sessions, tags, the invitation the account signed up with, and the
account's rows in the waitlist, early access, feature flags, feedback and banners. The columns of
`user` you name in `exportFields` come too; never name a secret.

It leaves out internal notes, early access request notes, server-only fields, block reasons, other
people's data, passwords and tokens, invite code use records, and everything your app keeps outside
the kit. The archive says `complete: false` when a part could not be read, the caller may not read
it, a part has more than 1000 rows (100 sessions or sign-in methods), or records need review. The
download link works for 5 minutes, only for the admin who asked
(`accountExport: { downloadSeconds }`), and nothing is stored.

### Records to review by hand

An email address can change hands, so a record that only matches it is not treated as the person's.
A waitlist entry is theirs only when it is linked to the account, carries its address, that address
is verified and the entry is not older than the account. An invitation is theirs only when their
sign-up accepted it.

Anything else that points at the account or its address is neither exported nor deleted. The panel
names each one (kind and id) before a deletion, with an export and after a deletion. Someone who
joined the waitlist before signing up is always in this list: check it and remove the entry yourself.

### What a deletion does

The admin reviews what is removed and kept, then types the account's email. The kit blocks the
account, ends its sessions, removes its tags, notes, invitation, waitlist entry, early access
requests, feature grants, feedback and votes, and banner dismissals, and only then deletes the
account through Better Auth and checks that the account, its sign-in methods and its sessions are
gone. Your `databaseHooks.user.delete` hooks run. A hook that refuses leaves the deletion
incomplete.

**Your own tables are yours**: make them cascade from `user`, or clean them in that hook. The kit
keeps the account's id on staff work it did, invite code use records, other invitations to the same
address and a record of the deletion (ids, step, dates).

You cannot delete yourself or staff (an admin, or a role your `permissions` map grants anything).
With `access` or `identity`, `protect` is required, because the kit cannot tell who else is staff.

If a step fails, the panel shows **Deletion incomplete** with the step, and **Retry deletion** runs
it again. The account stays blocked once the block step has passed; if blocking itself failed, it
may still have access. A finished deletion is never run again: if the account comes back, for
example from a backup, the kit refuses and you delete it in your app. A deletion cannot be undone,
and this is not a claim of compliance with any law.

With `session.cookieCache`, a signed cookie stays valid until its `maxAge`.

With your own `UserDirectoryPort`, implement `findUsersByIds`, `setUserStatus`,
`revokeAllUserSessions` and `deleteUser`; `exportUserData` adds your own fields to the archive.
`deleteUser` must resolve only once the account, its sign-in methods, sessions and cached copies are
gone, and throw otherwise. It can be called again with the same `operationId`, also when the account
is already gone. It also works on the [Convex component](/convex/#people), from 1.6.0.

To roll back, finish incomplete deletions, remove the options and drop `peopleDeletion`.

## Activity

Opening a person shows two tabs. **Overview** is the account, your `renderUserDetail` included.
**Activity** lists what happened to it, newest first, at most 50 events, with who did each one when
that was recorded.

The kit stores no history. It rebuilds events from the waitlist, early access and feature rows you
already have, and adds whatever your app returns from `activity`:

```ts
// `changes` stands for a table of yours.
people({
  hooks: {
    onStatusChange: ({ userId, status, actor }) =>
      changes.insert({ userId, event: `Status changed to ${status}`, actorId: actor.id }),
  },
  activity: async (_ctx, { userId }) =>
    (await changes.latestFor(userId)).map((row) => ({
      id: row.id,
      event: row.event,
      occurredAt: row.createdAt,
      actorId: row.actorId,
    })),
})
```

- Return at least your newest 51 events, so the panel can say that older ones exist. `source` is
  optional and defaults to `App`.
- Whoever may read People reads your events. Keep secrets and private notes out of them.
- The second argument has the account's `email` only when it is verified, and `null` otherwise.
  Look records up by `userId`.
- An add-on's events show only to a caller who may read that add-on (`waitlist.read`,
  `early-access.read`, `features.read`). On Better Auth that plugin's own admin rules and
  `permissions` decide, not the ones of `people()`.
- A source that fails or takes more than 3 seconds is listed as not loaded; the others still show.
- A verified-email waitlist (the default) links an entry to an account only once the address is
  verified, so an unverified account shows no waitlist events. With `requireVerifiedEmail: false`,
  the account's verified address must also be the entry's.
- Waitlist events from before the account was created are not shown, the join included: a deleted
  account's entry passes to the next account with the same address.
- A missing actor shows as "Actor unknown". The waitlist and early access do not record one, and a
  revoked feature grant leaves no event.

The same data is at `GET /people/profile?userId=`, which needs `people.read`.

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

A directory gets no end date until it declares `supportsBlockExpiry: true`. Declare it only if
`setUserStatus` honors `expiresAt`, ends the account's sessions, and `listUsers` stops reporting
the account as `blocked` after that instant. Return `banReason` and `banExpiresAt` on a blocked
account to show them in the panel.
