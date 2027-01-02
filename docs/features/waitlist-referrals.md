---
title: Waitlist referrals
description: Opt-in share codes, one credit per verified referral, and a ranking of the pending queue that leaves positions untouched.
lastVerified: 2027-01-01
paths:
  - packages/waitlist/src/service.ts
  - packages/waitlist/src/model.ts
  - packages/waitlist/src/definition.ts
  - packages/ui/src/components/waitlist-referral.tsx
  - packages/admin/src/waitlist-ranking.tsx
  - apps/playground/drizzle/0012_waitlist_referrals.sql
---

## What it does

With `waitlist({ referrals: true })`, people share a link and are credited when someone who joined
through it proves their email. Their status page shows the code, their verified referrals and a
referral rank; the panel adds a ranking view beside the queue. Off by default. Experimental.

## How it works

1. A join that creates an entry gets a random `referralCode`, and records `referrerId` when its
   `referral` body key names an existing code.
2. When an account with that email is verified, `referralCreditedAt` is set on the referred entry,
   whatever the state of its approval.
3. The referrer's `referralCount` is recounted from those timestamps, and only raised. A lost write
   is repaired by the next account update or the referrer's next `status` call.
4. Rank covers **pending** entries: more credits first, then the lower `position`. Equal credits and
   position share a rank. A decided entry has no rank, and `sortBy: 'rank'` with another `status`
   is a 400.
5. `status` (token or verified session) returns `referral: { code, verifiedReferrals, rank }`. The
   admin `list` takes `sortBy: 'rank'` and adds `referralRank`.

## Modes & flags

- `referrals: false` (default): same schema, responses and join behavior as before the feature.
- `referrals: true`: four optional columns (`referralCode`, `referrerId`, `referralCount`,
  `referralCreditedAt`), a `(status, referralCount, position)` index and a `referrals: true` key
  in `/waitlist/config`, which is what shows the panel tab.
- Migrate before turning it on. Rows that predate it read as zero credits and get their code on
  their first `status` call. Only people who hold a status link or an account can reach that code.
- A store without column defaults can leave those counts empty. `status` reads them as zero; the
  first admin ranking a service instance serves writes the zeros.
- Rollback: turn the option off; the columns are inert. To drop them, drop the two indexes on
  `referralCode` and `referrerId`, the ranking index, then the columns. Dropping loses the credits.

## Contracts

- `/waitlist/status` is `private, no-store`, refusals included, with referrals on or off.
- `join` answers `{ ok: true }` for every referral value: unknown, malformed, self, repeated or bot.
- Attribution belongs to the join that creates the entry. A later join cannot add or replace it.
- No credit when the referred and referring entries share an email or a linked account.
- The code leaves the server only through a proven `status` call (hooks and actions, which run on
  the server, see the row). Admin responses strip it, also after the option is turned off, and it
  cannot be sorted by.

## Decisions

- **The credit is a timestamp on the referred entry**, and the count is derived from it. A referred
  entry can carry one credit, so retries and concurrent verifications cannot add a second.
  _Rejected:_ incrementing a counter, or a credits table. _Reopen when:_ a referral can earn more
  than one credit or needs its own history.
- **Rank is computed from indexed counts; `position` never changes.** _Rejected:_ a stored rank,
  which every credit would have to rewrite. _Reopen when:_ ranking a page of the panel (two counts
  per credit level, one more per row under a search or filter) is measurably slow.
- **Only pending entries are ranked**, because a decided one is no longer in the queue.
  _Rejected:_ ranking the whole list. _Reopen when:_ a host rewards people after approval.
- **A credit does not wait for approval and needs a verified email even with
  `requireVerifiedEmail: false`**, because an unverified address costs nothing to invent.
  _Rejected:_ crediting the join itself. _Reopen when:_ hosts verify addresses outside Better Auth.
- **The panel copy says referrals "count toward your rank"**, not that each one moves you up,
  which a tie or a leader far ahead makes false.

## Gotchas

- Another address of the same person (plus-addressing included) cannot be detected and earns a
  credit once verified.
- Someone can join another person's address with their own code before that person does, and is
  credited when the owner verifies it.
- The trigger is a user create or update. An account already verified when its owner joins with a
  code is credited only at its next update.
- The Convex component package does not support `referrals`.
- Concurrency is tested against SQLite only. The unique `referralCode` column is nullable, and SQL
  Server allows one `NULL` in a unique index.
