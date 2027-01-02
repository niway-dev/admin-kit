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
3. Each module reports `included`, `not-permitted`, `unsupported`, `failed` or `truncated` (more than
   1000 rows of one kind, or 100 sessions). `complete` is true only when every one is `included`.

Deletion:

1. `POST /people/delete` takes `userId` and `email`. Before anything changes it checks: every
   provider it needs exists, the target is not the caller, the email matches, the account is not
   staff or protected, and the host's `confirm` returns `true`.
2. It claims the one `peopleDeletion` row of that account (a two-minute lease, renewed per stage, and
   a version check), so concurrent calls run it once.
3. Stages: block the account, revoke its sessions, purge People's rows, purge each installed add-on,
   `deleteUser` in the host, read the account back, then purge the kit's rows once more.
4. A stage that fails answers `status: 'incomplete'` with its `stage`. The account stays blocked.
   The same call retries from the start with the same `operationId`; every stage is safe to repeat.
   `GET /people/deletions` lists what did not finish, also when the account is already gone.

`GET /people/account` tells the panel what each action covers and why deletion is blocked.

## Data inventory

Every stored record that names a person, and what the two actions do with it. "Kit rows" are matched
by user id, never by email alone.

| Record                                                                                                                                                                         | Export                                                                              | Deletion                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Host `user`                                                                                                                                                                    | id, email, name, avatar, status, verified, dates, and the columns in `exportFields` | deleted by the host's `deleteUser`                                 |
| Host `account` (sign-in methods)                                                                                                                                               | provider and date only                                                              | deleted with the user                                              |
| Host `session`                                                                                                                                                                 | created, expires, user agent, IP; never the token                                   | revoked first, then deleted with the user                          |
| Host `verification`, your app's own tables                                                                                                                                     | not included                                                                        | yours: cascade from `user` or `databaseHooks.user.delete`          |
| `peopleUserTag`                                                                                                                                                                | tag names                                                                           | removed                                                            |
| `peopleNote` about the account                                                                                                                                                 | never                                                                               | removed                                                            |
| `peopleInvitation` that created the account                                                                                                                                    | email, status, dates                                                                | removed                                                            |
| Other `peopleInvitation` rows with that address                                                                                                                                | not included                                                                        | kept                                                               |
| `peopleInviteCode` claims                                                                                                                                                      | not included (one-way hash per code)                                                | kept                                                               |
| `waitlistEntry` linked to the account                                                                                                                                          | submitted fields, status, position, referral code and count                         | removed; entries it referred keep their place and lose the pointer |
| `earlyAccess`                                                                                                                                                                  | feature, status, note, dates, submitted fields                                      | removed                                                            |
| `featureGrant`                                                                                                                                                                 | key, source, date                                                                   | removed                                                            |
| `feedbackItem`                                                                                                                                                                 | own items                                                                           | removed, with every vote on them                                   |
| `feedbackVote`                                                                                                                                                                 | item id and date, never the other person's text                                     | removed                                                            |
| `bannerDismissal`                                                                                                                                                              | banner id and date                                                                  | removed                                                            |
| Hook outcome columns (`lastHook*`)                                                                                                                                             | not included                                                                        | go with their rows                                                 |
| Server-only `additionalFields` (`input: false`)                                                                                                                                | not included                                                                        | go with their rows                                                 |
| Actor ids: `peopleNote.authorId`, `invitedBy`, invite-code `createdBy` and `revokedBy`, banner `createdBy` and `updatedBy`, `featureState.updatedBy`, `featureGrant.decidedBy` | not included                                                                        | kept                                                               |
| `peopleDeletion`                                                                                                                                                               | not included                                                                        | kept: ids, status, stage, dates                                    |
| `enrich`, `activity`, external systems written by hooks, backups, logs                                                                                                         | not included                                                                        | yours                                                              |

`peopleTag`, `peopleSegment` and `banner` describe no one.

## Modes & flags

- `accountExport: true | { downloadSeconds }`: adds the export routes and `people.export`. 30 to 3600
  seconds. No table.
- `accountDeletion: { confirm, protect? }`: adds the deletion routes, `people.delete` and the
  `peopleDeletion` table. It needs a directory with `findUsersByIds`, `setUserStatus`,
  `revokeAllUserSessions` and `deleteUser`.
- `betterAuthUserDirectory({ allowDelete: true })`: off by default, so enabling deletion alone
  deletes nothing. `exportFields` names extra `user` columns to export.
- `recentSignIn(maxAgeSeconds = 600)`: a ready `confirm` for Better Auth.
- Neither option set: same routes, schema, config and panel as before.
- Migration: run your Better Auth generator and migration before turning deletion on. The playground
  ships `0013_account_deletion.sql`.
- Rollback: remove the option; the routes disappear and the table is inert. Finish incomplete
  deletions first, because their accounts stay blocked. Then drop `peopleDeletion`. Dropping it loses
  the record of past deletions. A finished deletion cannot be undone.

## Contracts

- Every route also needs `people.read`, and answers `private, no-store`.
- `people.delete` is enough to purge every add-on. An export needs the caller to read each add-on,
  by that add-on's own rules.
- Refusals: `EXPORT_UNAVAILABLE`, `USER_NOT_FOUND`, `DOWNLOAD_EXPIRED`, `DELETION_UNAVAILABLE`,
  `CANNOT_DELETE_SELF`, `EMAIL_MISMATCH`, `PROTECTED_ACCOUNT`, `CONFIRMATION_REQUIRED`,
  `DELETION_IN_PROGRESS`. A refusal changes nothing.
- `directory.deleteUser(ctx, { userId, actorId, operationId, reason? })` may be called again with the
  same `operationId`. A call that returns while the account still exists counts as a failure.
- An add-on holds data for People through `api.exportUser` and `api.purgeUser`. An installed add-on
  without `purgeUser` blocks every deletion.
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
- **A failed deletion leaves the account blocked.** _Rejected:_ restoring access to a half-deleted
  account. _Reopen when:_ hosts need a cancel action.
- **No stored archive**: a signed, actor-bound token and a rebuild at download. _Rejected:_ a file
  or table of exports, which would be one more copy of personal data. _Reopen when:_ an export is
  too large to build in a request.
- **An invitation belongs to an account only if its sign-up created it** (same address, accepted
  within five minutes of the account). _Rejected:_ every invitation with that address, which may be
  an earlier owner's. _Reopen when:_ invitations store the user id.
- **Staff are protected by default.** _Rejected:_ letting `people.delete` remove other admins.
  _Reopen when:_ hosts need to offboard staff from the panel.
- **Invite-code claims and actor ids stay.** A code use is never given back, and staff work keeps
  its author. _Rejected:_ rewriting history. _Reopen when:_ a host must erase staff identities.

## Gotchas

- With Better Auth's `session.cookieCache`, a request from a still-cached session can write a new row
  while a deletion runs. The last pass removes rows with that user id; it cannot recall what your own
  routes did, and a waitlist entry can survive without its account link once the user is gone.
- A waitlist entry is linked to an account by its verified address. A pending or approved entry that
  an earlier owner of a recycled address made is linked, exported and deleted with the new account.
- The invitation is not found if the account's email changed after sign-up.
- A deleted person's address can be invited and can sign up again.
- An attempt that dies without writing its failure shows as running for up to two minutes.
- The incomplete list holds the 50 newest.
- The Convex component package has no `peopleDeletion` table, so `accountDeletion` does not run on it.
- Concurrency is tested against SQLite only.

## Verification

- `packages/admin-kit/src/account-privacy.test.ts` installs every add-on on a real Better Auth
  instance and covers export, permissions, changed identity, missing providers, host and store
  failures, resume, concurrent repeats, re-invitation and disabled installs.
- `packages/admin/src/people-section.test.tsx`, `People privacy`, covers the panel.
- The playground (`apps/playground`) has both options on.
