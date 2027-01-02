---
title: Tags and segments
description: The People opt-in that tags accounts, saves filters and grants early access to an audience.
lastVerified: 2027-01-01
paths:
  - packages/people/src/audiences.ts
  - packages/people/src/definition.ts
  - packages/people/src/service.ts
  - packages/admin/src/people-audiences.tsx
  - packages/admin/src/people-section.tsx
  - packages/early-access/src/service.ts
  - apps/playground/drizzle/0007_tags_and_segments.sql
---

## What it does

With `people({ tags: true })`, an admin tags accounts, filters [People](people.md) by tag, saves a
filter as a named segment and grants early access to a selection or to everyone matching.
Experimental.

## How it works

1. Three models: `peopleTag`, `peopleUserTag` (unique `membershipKey`) and `peopleSegment` (status,
   search and tag ids as a JSON string).
2. A tag filter reads the memberships, loads those accounts by id, applies status and search, then
   pages. Without a tag, the directory filters and pages as before.
3. "Grant early access" fixes the account ids when the dialog opens and sends them, in batches, to
   Early Access's `POST /early-access/bulk-grant`, which runs `grant` once per account.
4. The dialog lists who was skipped or failed. Retry sends only the accounts not yet processed.
5. Code outside the panel asks `isInSegment(userId, segmentId)`, through `wire` or the Better Auth
   plugin.

## Contracts

- Reads need `people.read`; every tag or segment write needs `people.tags`; a grant needs
  `early-access.grant`. Each is checked on every request, so on every batch.
- People never grants. Only Early Access's route does, with its required fields and hooks.
- Bounds: 10 tags per filter, 200 tags, 100 segments, 1000 accounts per audience. Past the last the
  result says `incomplete` and a whole-audience action is refused (`INCOMPLETE_RESULTS`).
- A tag that no longer exists matches nobody, and `isInSegment` answers `false` when unsure.
- Without `tags`, there are no tables, routes, config fields or `isInSegment`.

## Decisions

- **Tags and segments are opt-in.** _Rejected:_ on by default, which needs a migration on every
  People host. _Reopen when:_ a major release.
- **A segment is a saved status, search and required tags**, never an expression. _Rejected:_ a
  query language or filters over `meta`, which the kit cannot read. _Reopen when:_ hosts need
  "any of" or exclusions.
- **A grant is a one-time snapshot**, and the panel says so. _Rejected:_ a segment that keeps
  granting, which needs a job and a rule for leaving. _Reopen when:_ hosts ask for live rules.
- **Removing a tag revokes nothing.** _Rejected:_ tying grants to membership, which makes a tag
  edit take access away. _Reopen when:_ a flag targets a segment directly.
- **Filtering happens in the service, by account id.** _Rejected:_ a join with the host's user
  table, which the directory port does not offer. _Reopen when:_ audiences pass 1000 accounts.
- **Bulk grant belongs to Early Access and loops `grant`.** _Rejected:_ a second write path in
  People, which would skip its policies. _Reopen when:_ a batch is too slow one by one.

## Gotchas

- Deleting a tag keeps it in the segments that held it, so they match nobody until edited.
- With a tag filter the list has no cursor: it pages by offset over the matched audience.
- Rolling back: remove `tags: true`, then drop `peopleUserTag`, `peopleSegment` and `peopleTag`.
  Early access granted from a segment stays.
- Verified by `packages/people/src/audiences.test.ts`, `packages/early-access/src/early-access.test.ts`
  and `packages/admin/src/people-audiences.test.tsx`.
