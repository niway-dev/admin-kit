---
title: People
description: The people add-on - the host's accounts in the panel, optional invitations, and slots for the host's plans and usage.
lastVerified: 2027-01-01
paths:
  - packages/people/src
  - packages/core/src/ports.ts
  - packages/admin/src/people-section.tsx
---

## What it does

Lists the accounts a host already has, changes their status, and optionally invites addresses.
The host adds its own plan, subscription or usage data to each row. Experimental.

## How it works

1. A `UserDirectoryPort` reads the accounts; `betterAuthUserDirectory()` reads Better Auth's.
2. `enrich` is called once per page with its users. When it fails, the page is still listed and
   says so.
3. Invitations live in the kit's `peopleInvitation` model. A new account with an invited address marks
   its invitation accepted.
4. `PeopleSection` renders the list; `AdminPanel`'s `people` prop fills the host slots.
5. A `permissions` map limits who may read, invite, revoke, change a status or run an action
   ([action permissions](action-permissions.md)).
6. A block takes a reason and, when the directory can lift it, an end date
   ([temporary blocks](temporary-blocks.md)).
7. The drawer's Overview and Activity tabs show one account and what happened to it
   ([user history](user-history.md)).
8. With `tags: true`, accounts carry tags and filters are saved as segments
   ([tags and segments](tags-and-segments.md)).
9. With `notes: true`, the drawer has a Notes tab for the team
   ([internal notes](internal-notes.md)).
10. With `sessions: true`, the drawer lists an account's sessions and ends them
    ([active sessions](active-sessions.md)).
11. With `inviteCodes: true`, admins hand out sign-up links with a usage cap
    ([invite codes](invitation-codes.md)).
12. With `accountExport` or `accountDeletion`, the drawer has a Privacy tab to export or delete one
    account ([account export and deletion](account-privacy.md)).

## Decisions

- **Accounts come through a port; the kit keeps no user table of its own.** _Rejected:_ copying
  users into a kit model, which drifts from the auth system. _Reopen when:_ a host needs people
  with no account beyond invitations.
- **Host business data is an opaque `meta` value with render slots**, not typed plan or
  subscription models. _Rejected:_ kit-owned billing fields. _Reopen when:_ the kit has to filter
  or sort by that data.
- **`invite-only` is reported, not enforced**: the host gates sign-up with `isInvited(email)`.
  _Rejected:_ the plugin rejecting sign-ups, which would also catch the host's other ways of
  creating accounts. _Reopen when:_ hosts ask the kit to gate it.
- **`findUsersByIds` is an optional port method** that host actions use to load their targets;
  without it the service scans pages. _Rejected:_ making it required. _Reopen when:_ a directory
  is too large to scan.

- **The invitations model is `peopleInvitation`**, so it lives beside the `organization` plugin's
  `invitation`. _Rejected:_ the shorter name, which Better Auth would merge with that one.
  _Reopen when:_ the kit builds on the organization plugin's invitations.
- **A status changes only with the `admin` plugin or `allowStatusUpdate: true`**, because the
  plugin is what makes a ban stop sign-ins. _Rejected:_ writing any `banned` column.
- **A host section with the id `people` wins over the built-in one.** _Rejected:_ reserving the
  id, which breaks hosts that had that section first. _Reopen when:_ a major release.

## Gotchas

- Status filters and counts read the ids of every banned account and pass them to the query, so
  an expired ban counts as active. A very large ban list (tens of thousands) would pass the
  database's parameter limit.
- `createAdminKitClient()` always includes `people`.
- The kit deletes no account on its own: with `accountDeletion`, it calls the host's `deleteUser`
  ([account export and deletion](account-privacy.md)).
