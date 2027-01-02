---
title: Account export and deletion
description: Opt-in, permission-gated export of what the kit holds about one account, and a resumable deletion that goes through the host.
lastVerified: 2027-01-01
paths:
  - packages/people/src/privacy.ts
  - packages/people/src/definition.ts
  - packages/people/src/adapters/better-auth.ts
  - packages/core/src/user-data.ts
  - packages/core/src/ports.ts
  - packages/admin/src/person-privacy.tsx
  - packages/admin-kit/src/account-privacy.test.ts
  - apps/playground/drizzle/0013_account_deletion.sql
---

## What it does

Lets staff answer an account request from the People drawer: download a JSON of what the kit holds
about one account, or delete that account from the kit and then from the host. Two separate opt-ins,
both off by default. Experimental. It covers the records listed below and nothing else; it is not a
claim of compliance with any law.

## How it works

Export:

1. `POST /people/export` builds the archive once to report what it covers, and returns a token bound
   to the admin who asked, good for `downloadSeconds` (300 by default).
2. `POST /people/export/download` builds it again with that admin's current permissions and returns
   the JSON. Nothing is stored. The token is not single-use.
3. Each module reports `included`, `needs-review`, `not-permitted`, `unsupported`, `failed` or
   `truncated` (more than 1000 rows of one kind, or 100 sessions or sign-in methods). `complete` is
   true only when every one is `included`.

Deletion:

1. `POST /people/delete` takes `userId` and `email`. Before anything changes it checks: every
   provider it needs exists, the target is not the caller, the email matches, the account is not
   staff or protected, and the host's `confirm` returns `true`.
2. It claims the one `peopleDeletion` row of that account (a two-minute lease, renewed per stage, and
   a version check), so concurrent calls run it once.
3. Stages: block the account for good (a timed block becomes permanent), revoke its sessions, purge
   People's rows, purge each installed add-on, `deleteUser` in the host, read the account and its
   sessions back, then purge the kit's rows once more.
4. A stage that fails answers `status: 'incomplete'` with its `stage`. Once the block stage
   (`suspend`) has passed the account stays blocked; a deletion that stopped in it may still have
   access. The same call retries from the start with the same `operationId`; every stage is safe to
   repeat. `GET /people/deletions` lists what did not finish, also when the account is already gone.
5. A finished deletion is never reopened: asking again returns the stored outcome. If the account
   exists again (a restored backup) the call is refused with `ACCOUNT_RESTORED`.

Records to review: a record that points at the account or its address, but cannot be proven to be
this person's, is neither exported nor deleted. It is named (`module` and `id`) in the deletion
preview, the export and its file, and the deletion outcome, which stores the list.

`GET /people/account` tells the panel what each action covers and why deletion is blocked.

## Data inventory

Every stored record that names a person, and what the two actions do with it. "Kit rows" are matched
by user id, never by email alone.

| Record                                                                                                                                                                         | Export                                                                              | Deletion                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Host `user`                                                                                                                                                                    | id, email, name, avatar, status, verified, dates, and the columns in `exportFields` | deleted by the host's `deleteUser`                                 |
| Host `account` (sign-in methods)                                                                                                                                               | provider and date only, the first 100                                               | deleted by `deleteUser`, and read back                             |
| Host `session`                                                                                                                                                                 | created, expires, user agent, IP; never the token                                   | revoked first; rows and cached copies read back                    |
| Host `verification`, your app's own tables                                                                                                                                     | not included                                                                        | yours: cascade from `user` or `databaseHooks.user.delete`          |
| `peopleUserTag`                                                                                                                                                                | tag names                                                                           | removed                                                            |
| `peopleNote` about the account                                                                                                                                                 | never                                                                               | removed                                                            |
| `peopleInvitation` whose `acceptedUserId` is the account                                                                                                                       | email, status, dates                                                                | removed                                                            |
| Other `peopleInvitation` rows with that address                                                                                                                                | named for review                                                                    | kept, named for review                                             |
| `peopleInviteCode` claims                                                                                                                                                      | not included (one-way hash per code)                                                | kept                                                               |
| `waitlistEntry` proven to be theirs                                                                                                                                            | submitted fields, status, position, referral code and count                         | removed; entries it referred keep their place and lose the pointer |
| Any other `waitlistEntry` linked to the account or holding its address                                                                                                         | named for review                                                                    | kept, named for review                                             |
| `earlyAccess`                                                                                                                                                                  | feature, status, dates, submitted fields; never `note`                              | removed                                                            |
| `featureGrant`                                                                                                                                                                 | key, source, date                                                                   | removed                                                            |
| `feedbackItem`                                                                                                                                                                 | own items                                                                           | removed, with every vote on them                                   |
| `feedbackVote`                                                                                                                                                                 | item id and date, never the other person's text                                     | removed                                                            |
| `bannerDismissal`                                                                                                                                                              | banner id and date                                                                  | removed                                                            |
| Hook outcome columns (`lastHook*`)                                                                                                                                             | not included                                                                        | go with their rows                                                 |
| Server-only `additionalFields` (`input: false`)                                                                                                                                | not included                                                                        | go with their rows                                                 |
| Actor ids: `peopleNote.authorId`, `invitedBy`, invite-code `createdBy` and `revokedBy`, banner `createdBy` and `updatedBy`, `featureState.updatedBy`, `featureGrant.decidedBy` | not included                                                                        | kept                                                               |
| `peopleDeletion`                                                                                                                                                               | not included                                                                        | kept: ids, status, stage, dates, records to review                 |
| `enrich`, `activity`, external systems written by hooks, backups, logs                                                                                                         | not included                                                                        | yours                                                              |

`peopleTag`, `peopleSegment` and `banner` describe no one.

## Modes & flags

- `accountExport: true | { downloadSeconds }`: adds the export routes and `people.export`. 30 to 3600
  seconds. No table; with invitations, the `acceptedUserId` column.
- `accountDeletion: { confirm, protect? }`: adds the deletion routes, `people.delete` and the
  `peopleDeletion` table. It needs a directory with `findUsersByIds`, `setUserStatus`,
  `revokeAllUserSessions` and `deleteUser`.
- `betterAuthUserDirectory({ allowDelete: true })`: off by default, so enabling deletion alone
  deletes nothing. `exportFields` names extra `user` columns to export.
- `recentSignIn(maxAgeSeconds = 600)`: a ready `confirm` for Better Auth.
- Neither option set: same routes, schema, config and panel as before.
- Migration: run your Better Auth generator and migration before turning either on. The playground
  ships `0013_account_deletion.sql`.
- Rollback: remove the option; the routes disappear and the table is inert. Finish incomplete
  deletions first, because their accounts may stay blocked. Then drop `peopleDeletion`. Dropping it loses
  the record of past deletions. A finished deletion cannot be undone.

## Contracts

- Every route also needs `people.read`, and answers `private, no-store`.
- `people.delete` is enough to purge every add-on. An export needs the caller to read each add-on,
  by that add-on's own rules.
- Refusals: `EXPORT_UNAVAILABLE`, `USER_NOT_FOUND`, `DOWNLOAD_EXPIRED`, `DELETION_UNAVAILABLE`,
  `CANNOT_DELETE_SELF`, `EMAIL_MISMATCH`, `PROTECTED_ACCOUNT`, `CONFIRMATION_REQUIRED`,
  `DELETION_IN_PROGRESS`, `ACCOUNT_RESTORED`. A refusal changes nothing.
- `directory.deleteUser(ctx, { userId, actorId, operationId, reason? })` resolves only once the
  account, its sign-in methods, its sessions and their cached copies are gone, and throws while one
  remains. It is called again with the same `operationId`, also when the account is already gone, to
  remove what stayed. The kit can only check the account and, with `listUserSessions`, the sessions.
- `accountDeletion.confirm(ctx, { actorId, userId })` must check that `actorId` is who confirms.
  `recentSignIn` accepts only a session of that admin.
- An add-on holds data for People through `api.exportUser` and `api.purgeUser`. An installed add-on
  without `purgeUser` blocks every deletion. `api.findUserRecords` is optional: it splits the ids of
  an account's records into `owned` and `review`.
- Staff are never deleted: the `admin` role, `adminRoles`, `isAdmin`, or a role the `permissions` map
  grants anything. `access` and `identity` decide per request, so with them `protect` is required.

## Decisions

- **Deletion is two opt-ins deep**, `accountDeletion` and the directory's `allowDelete`, because it
  cannot be undone. _Rejected:_ deleting whenever the directory can. _Reopen when:_ hosts find the
  second switch redundant in practice.
- **The host deletes the account; the kit only calls it and reads back.** _Rejected:_ deleting host
  rows from the kit. _Reopen when:_ never while host accounts stay authoritative.
- **Resumable stages over one transaction**, on a durable row with a lease and a version check,
  because the stores and the host share no transaction. _Rejected:_ a best-effort pass with no
  record. _Reopen when:_ a host port offers a transaction across both.
- **A failed deletion leaves the account blocked**, once the block took. _Rejected:_ restoring access to a half-deleted
  account. _Reopen when:_ hosts need a cancel action.
- **No stored archive**: a signed, actor-bound token and a rebuild at download. _Rejected:_ a file
  or table of exports, which would be one more copy of personal data. _Reopen when:_ an export is
  too large to build in a request.
- **An invitation belongs to an account only if the account's sign-up accepted it**, recorded as
  `acceptedUserId`, because an address can change hands and closeness in time proves nothing.
  _Rejected:_ every invitation with that address; one accepted within minutes of the account.
  _Reopen when:_ hosts need older, unrecorded invitations matched automatically.
- **A waitlist entry is the account's only with proof**: linked to it, the same address, that
  address verified, and the entry not older than the account. The link alone is only an address
  match. Anything else is named for review. _Rejected:_ trusting the link, which can delete an
  earlier owner's or a stranger's entry. _Reopen when:_ entries record who proved the address.
- **Staff are protected by default.** _Rejected:_ letting `people.delete` remove other admins.
  _Reopen when:_ hosts need to offboard staff from the panel.
- **Invite-code claims and actor ids stay.** A code use is never given back, and staff work keeps
  its author. _Rejected:_ rewriting history. _Reopen when:_ a host must erase staff identities.

## Gotchas

- With Better Auth's `session.cookieCache`, a signed cookie stays valid until its `maxAge`; it
  cannot be revoked, and its request can write a new row while a deletion runs.
- With a secondary storage, only the sessions listed in `active-sessions-<userId>` can be found and
  removed.
- Someone who joined the waitlist and signed up later has an entry older than the account, so it is
  never exported or deleted on its own: it is always left for review.
- The ownership rule cannot tell apart an earlier owner's entry made after the account existed, if
  the account later changed to that address.
- An invitation accepted before `acceptedUserId` existed is found only at the account's current
  address, for review.
- The request note a person sent for early access is left out of the export with the admin's notes:
  the row does not say who wrote it.
- A deleted person's address can be invited and can sign up again.
- An attempt that dies without writing its failure shows as running for up to two minutes.
- The incomplete list holds the 50 newest.
- On the Convex component `accountDeletion` needs 1.6.0 or later, which added `peopleDeletion`.
- `people.api.purgeUser` removes People's rows only. Other add-ons' rows and the account are the host's.
- Concurrency is tested against SQLite only.

## Verification

- `packages/admin-kit/src/account-privacy.test.ts` installs every add-on on a real Better Auth
  instance and covers export, permissions, changed identity, missing providers, host and store
  failures, resume, concurrent repeats, re-invitation and disabled installs.
- `packages/admin/src/people-section.test.tsx`, `People privacy`, covers the panel.
- The playground (`apps/playground`) has both options on.
