---
title: Temporary blocks
description: Block an account until someone unblocks it or until a chosen instant, with an optional reason.
lastVerified: 2027-01-01
paths:
  - packages/people/src/service.ts
  - packages/people/src/definition.ts
  - packages/people/src/adapters/better-auth.ts
  - packages/core/src/ports.ts
  - packages/admin/src/block-dialog.tsx
---

## What it does

An admin blocks an account until they unblock it, for one hour, 24 hours, seven days or until a
date and time they choose, with an optional reason. Current sessions end, new sign-ins are
refused, and a timed block stops applying by itself. Part of [People](people.md).

## How it works

1. `POST /people/set-status` takes `reason` (trimmed, up to 500 characters) and `expiresAt` (an
   ISO instant with a zone). The service refuses an end that is not in the future, or on any
   status but `blocked`.
2. `/people/config` reports `canSetBlockExpiry`, true only when the directory declares
   `supportsBlockExpiry` and the caller may change a status.
3. The Better Auth directory writes the admin plugin's `banned`, `banReason` and `banExpires`,
   then ends the account's sessions. Activating clears all three.
4. An expired block reads as the account's own status in rows, filters and counts, without its
   reason or date. Better Auth clears the columns at the next sign-in.
5. `onStatusChange` receives `expiresAt`, `null` for a permanent block.

## Decisions

- **Timed blocking is a separate capability of the directory.** A directory that ignores
  `expiresAt` would block for good, so the request is refused instead. _Rejected:_ sending the
  date to every directory. _Reopen when:_ the port gets a versioned contract.
- **Better Auth offers it only with the `admin` plugin**, which is what lifts an expired ban;
  `allowStatusUpdate: true` alone gives permanent blocks. _Rejected:_ trusting the host's own
  code to read `banExpires`. _Reopen when:_ a host that enforces it itself asks.
- **No cleanup job and no auth check of the kit's own**: expiry is read from the stored date.
  _Rejected:_ a scheduled job, which every host would have to run. _Reopen when:_ the host needs
  an event at the moment a block ends.
- **A reason is sent only to callers who have `people.status`**. _Rejected:_ a separate
  operation for reading reasons. _Reopen when:_ support staff must read reasons without blocking.
- **A failed session end keeps the block** and answers `409 SESSIONS_NOT_ENDED`; blocking again
  retries. _Rejected:_ undoing the block, which would let the person sign in again.
- **A timed block keeps the inactive mark**, so the account is inactive again afterwards.

## Gotchas

- After a `SESSIONS_NOT_ENDED` the hook has not run, and once the list reloads the account shows
  as blocked: unblock and block again to retry from a fresh page.
- A custom `setUserStatus` must end the sessions itself; the dialog tells the admin they end.
- No migration: `banReason` and `banExpires` are columns the `admin` plugin already has.
  Rolling back the kit leaves a running timed block in place, and Better Auth still lifts it.
