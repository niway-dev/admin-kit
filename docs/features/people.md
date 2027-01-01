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
3. Invitations live in the kit's `invitation` model. A new account with an invited address marks
   its invitation accepted.
4. `PeopleSection` renders the list; `AdminPanel`'s `people` prop fills the host slots.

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

## Gotchas

- The `invitation` model has the same name as the one of Better Auth's `organization` plugin. With
  that plugin installed, `people()` fails at startup unless `invitations: false`.
- `createAdminKitClient()` always includes `people`, and `people` is now a reserved section id.
