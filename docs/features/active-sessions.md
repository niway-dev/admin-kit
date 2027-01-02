---
title: Active sessions
description: The People opt-in that lists an account's live sessions and ends one or all of them without blocking it.
lastVerified: 2027-01-01
paths:
  - packages/people/src/sessions.ts
  - packages/people/src/device.ts
  - packages/people/src/adapters/better-auth.ts
  - packages/people/src/definition.ts
  - packages/core/src/ports.ts
  - packages/admin/src/person-sessions.tsx
  - packages/admin/src/people-section.tsx
  - apps/playground/src/server/auth.ts
---

## What it does

With `people({ sessions: true })`, a person's drawer in [People](people.md) gets a **Sessions** tab
with the devices signed in to the account. Support can end one, or all of them, and the account stays
usable. Experimental.

## How it works

1. Nothing is stored by the kit: no model, no migration. The host's directory holds the sessions.
2. Three optional `UserDirectoryPort` methods: `listUserSessions`, `revokeUserSession` and
   `revokeAllUserSessions`. Each has its own capability, route, button and permission.
3. `GET /people/sessions` returns the 50 newest live sessions: id, device label, start, expiry and
   whether it is the caller's own. `truncated` says there are more.
4. `POST /people/sessions/revoke` finds the session by id and account together, then ends it.
5. `POST /people/sessions/revoke-all` checks the account exists, then ends every session it has.
6. The Better Auth adapter reads the database or `secondaryStorage`, wherever the sessions are, and
   ends them through Better Auth's internal adapter.
7. The panel confirms both actions with the account's name and email, and warns about the operator's
   own session. A failed load offers **Retry**.

## Contracts

- Every route needs `people.read` plus its own of `people.sessions.read`, `people.sessions.revoke`
  and `people.sessions.revoke-all`. Responses are `private, no-store`, errors included.
- A token, IP address, user agent or cookie never leaves the server, and a failure logs only the
  account id and the error's name.
- Ending a session that is gone, expired or another account's answers `{ revoked: false }`.
- A session the host could not end answers 409 (`SESSIONS_NOT_ENDED` or `SESSIONS_FAILED`). Ending
  one leaves it listed, so a retry can end it.
- Ending all, and blocking, also end the sessions of a secondary storage that writes but cannot
  delete, and still answer 409.
- Without `sessions`, there is no route, permission in use, config field or tab.

## Decisions

- **Sessions are opt-in.** _Rejected:_ on by default, which shows every People host a way to sign
  people out that it did not ask for. _Reopen when:_ a major release.
- **A directory without a method hides that action.** _Rejected:_ deleting rows of the session
  table, which leaves a copy in secondary storage still signed in. _Reopen when:_ never for cached
  sessions.
- **The list is bounded to 50, newest first, with no paging.** Ending all still ends the ones not
  shown. _Rejected:_ cursors, for a case support rarely meets. _Reopen when:_ a host has accounts
  that need more.
- **Only a device label is shown**, such as "Chrome · macOS". _Rejected:_ the IP address or user
  agent, which is personal data support does not need to end a session. _Reopen when:_ a host needs
  location to tell sessions apart, with its own permission.
- **Cookie cache is reported, not defeated.** Better Auth may accept a cached cookie until it
  expires, and the panel says for how long. _Rejected:_ changing the host's cache settings or
  writing revocation markers. _Reopen when:_ Better Auth offers per-session invalidation.
- **Ending a session is not in the activity history.** _Rejected:_ a kit table of revocations.
  _Reopen when:_ an audit log of operator actions is asked for.

## Gotchas

- Better Auth unlists a session before it deletes the token. The adapter deletes the token from
  secondary storage first, so a storage failure cannot leave a live session nobody can see. It then
  removes the token from `active-sessions-<userId>` itself, because Better Auth no longer can. If a
  delete hook refuses, the cached copy is written back.
- On Better Auth 1.7.7 a failed delete while ending all is only logged, and the cached copies keep
  signing in. The adapter then deletes what is left itself and, where that fails, overwrites the
  copy with one that reads as no session. A storage that takes no writes either keeps them until
  ending all succeeds.
- Routes of your app that read `getSession` with cookie cache on keep accepting an ended session for
  up to `cookieCache.maxAge`. The kit's admin checks read the stored session.
- A host `session.delete` hook that refuses the delete makes the request answer 409.
- Rolling back: remove `sessions: true`. There is nothing to drop.
- Verified by `packages/people/src/people.test.ts` (four storage setups),
  `packages/people/src/definition.test.ts` and `packages/admin/src/people-section.test.tsx`.
