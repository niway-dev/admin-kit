---
title: Invite codes
description: The People opt-in for sign-up links limited to a number of uses, with server-only reserve, commit and release hooks for the host's sign-up.
lastVerified: 2027-01-01
paths:
  - packages/people/src/invite-codes.ts
  - packages/people/src/model.ts
  - packages/people/src/definition.ts
  - packages/people/src/adapters/better-auth.ts
  - packages/core/src/permissions.ts
  - packages/admin/src/invite-codes.tsx
  - apps/playground/src/server/auth.ts
---

## What it does

With `people({ inviteCodes: true })`, an admin creates sign-up links that work a set number of times,
with an optional expiry and label, sees how many uses are left and revokes them. The host's sign-up
decides what a code lets someone do: the kit intercepts no sign-up. Experimental.

## How it works

1. One model, `peopleInviteCode`: the SHA-256 digest of the code, its limits, a `version` and the
   claims on it. The code and link are answered once, by the create route.
2. The host calls `reserve({ code, requestId, subject })`, then `commit` before granting access, or
   `release` when its sign-up fails. They are server-only.
3. A claim is a hold until committed. A hold past `holdSeconds` (15 minutes) counts for nothing.
4. Every change reads the row, decides, and writes only if `version` is unchanged, so one atomic
   write enforces both the cap and one claim per person. A lost write decides again.

## Contracts

- Admin routes need `people.read` plus `people.invite-codes.read`, `.create` or `.revoke`.
  Responses are `private, no-store`, errors included. No route is public.
- `subject` must be an identity the host verified. The stored claim keys are digests scoped to the
  code, so neither the subject nor the request id is stored.
- `reserve` is repeatable: the same request gets the same hold, never a longer one.
- `commit` needs a live hold on a code that is neither expired nor revoked. Once made, repeating it
  stays `ok`, and `release` never gives that use back.
- A caller that crashed retries the same call. A hold nobody finishes returns by itself.
- An unknown, closed or full code answers `{ ok: false }`, with no reason.
- Under contention `reserve` and `commit` (and `release`) can throw `INVITE_CODE_BUSY` (409) after 50
  lost writes. It is not a refusal and nothing was written: the host retries the same call.
- It is on only with an atomic write: Better Auth's `kysely`, `drizzle`, `mongodb-adapter` and
  `memory` adapters, or the host's `inviteCodes.atomic.compareAndSet`. On the Convex component that is
  `convexInviteCodeAtomic(store)`.

## Decisions

- **One compare-and-swap on the code row decides everything.** _Rejected:_ a redemption table plus
  a counter, which needs a transaction Better Auth adapters do not run by default, and one row per
  slot with a unique key, which trusts indexes a host may not have migrated. _Reopen when:_ a code
  needs more uses than one row holds.
- **Redemption records are the claims on the code row, not a second model.** _Rejected:_ a
  `peopleInviteRedemption` table, which cannot be written atomically with the count. _Reopen when:_
  the panel has to list or search who redeemed.
- **A code has at most 500 uses**, so the claims fit MySQL's 64 KB `TEXT`. _Rejected:_ unlimited
  codes, which are open sign-up. _Reopen when:_ a host runs a larger campaign.
- **Adapters qualify by id, from their source** (Better Auth 1.7.32): Kysely and Drizzle guard one
  `UPDATE` or lock the row in a MySQL transaction, MongoDB uses `findOneAndUpdate`, memory checks
  and writes with no `await`. _Rejected:_ Prisma, whose `update` may not be one statement, and
  unknown adapters, whose fallback reads and then writes. _Reopen when:_ their source settles it, or
  Better Auth's version changes the operation.
- **One person holds one claim per code.** A second request is refused while the first holds.
  _Rejected:_ moving the hold to the newest request, which lets two sign-ups of one person both
  believe they hold it. _Reopen when:_ abandoned sign-ups lock people out for too long.
- **Three new permissions**, not `people.invite`. _Rejected:_ reuse, which would let every role that
  invites by email start handing out links. _Reopen when:_ never for creation.
- **The kit has no public redeem route.** _Rejected:_ hooking Better Auth sign-up, which cannot know
  which identity the host considers verified. _Reopen when:_ a host asks for a ready-made flow.

## Gotchas

- A sign-up that retries with a new `requestId` is refused until its old hold ends. Derive the id
  from something the retry keeps.
- Never pass a typed, unconfirmed or reusable email as `subject`.
- Memory adapter: one process only, and nothing survives a restart.
- Rolling back: remove `inviteCodes` and drop `peopleInviteCode`. Accounts are untouched.
- Verified by `packages/people/src/people.test.ts` (Kysely on SQLite, memory),
  `packages/people/src/definition.test.ts` and `packages/admin/src/people-section.test.tsx`.
  PostgreSQL (Kysely, Drizzle) and MySQL (Kysely) were raced by hand once; MongoDB never was.
