---
title: User history
description: The People drawer's Activity tab - one account's events, merged from the installed add-ons and the host.
lastVerified: 2027-01-01
paths:
  - packages/people/src/history.ts
  - packages/people/src/definition.ts
  - packages/people/src/service.ts
  - packages/admin/src/person-activity.tsx
  - packages/core/src/ports.ts
---

## What it does

Support opens a person in [People](people.md) and reads what happened to their account: when, from
where, and who did it when that was recorded. The kit stores no history of its own. Experimental.

## How it works

1. `GET /people/profile?userId=` needs `people.read` and resolves the account by its stable id.
2. `waitlist`, `early-access` and `features` expose `api.historyForUser`; People finds them through
   `wire(siblings)`. Each rebuilds events from the rows it already keeps.
3. The host may pass `people({ activity })`, which returns events from its own records. The
   playground feeds it from `onStatusChange`.
4. Sources are read at once, each with 3 seconds. Events are deduplicated by source and id, sorted
   newest first, and capped at 50 with `truncated`.
5. The drawer reads the profile when the Activity tab opens. It lists failed sources as incomplete
   and says when the caller's role hides some.

## Contracts

- A sibling's events need that module's `<module>.read`. On Better Auth the sibling plugin's own
  admin and permission rules decide it (`canRead` on the plugin), not the People plugin's map; a
  plugin without `canRead` is hidden.
- Events match the account id only. Sources get the email only when the account verified it, and
  the account's `createdAt`.
- Waitlist events older than the account are left out. With `requireVerifiedEmail: false` the
  account's verified email must also be the entry's.
- Host events have no extra permission: whoever may read People reads them, so keep secrets out.

## Decisions

- **No audit table in the kit; history is read from add-on rows and the host.** _Rejected:_ the
  [append-only audit log](../adr/0505-append-only-audit-log.md)
  that is still only proposed, which needs a migration on every host and cannot
  recover the past. _Reopen when:_ hosts without activity storage need a complete trail.
- **Never invent an event or an actor.** The waitlist and early access store no decider, so they
  show "Actor unknown"; a revoked feature grant leaves no row, and no event. _Rejected:_ inferring
  from mutable fields. _Reopen when:_ a module stores who decided.
- **Match by user id, not email.** Invitations are keyed by address, so they are not listed.
  _Rejected:_ joining on email, which hands a recycled address the old owner's history. _Reopen
  when:_ an invitation records the account that accepted it.
- **A grant that takes over an opt-in is re-dated** to the grant. _Rejected:_ keeping the opt-in
  time, which dates the grant before it happened. Rows promoted earlier keep the old time. _Reopen
  when:_ grants gain their own decision time.
- **No waitlist event from before the account existed.** The link is an address match that a
  deleted account's successor also gets. The cost: joining or being approved before sign-up is not
  shown. _Rejected:_ trusting the link, which shows the previous owner's history; a `linkedAt`
  column, which needs a migration on every host and cannot tell old rows apart. _Reopen when:_
  the waitlist records which account an entry was first linked to.
- **A completed waitlist entry with no account is not relinked** to a new sign-up with that
  address: its account was deleted. _Rejected:_ adopting it. _Reopen when:_ the host can say the
  person is the same.
- **One slow source cannot hold the page:** 3 seconds, then it is reported as unavailable.
  _Reopen when:_ a host's healthy source needs longer.

## Gotchas

- A waitlist entry is linked to an account at sign-up. With `requireVerifiedEmail` (the default)
  an unverified account shows no waitlist events.
- Someone who joins the waitlist and then signs up, the usual order, shows only what happened to
  the entry after the account was created.
- The playground keeps its status changes in memory; restarting it empties them.
