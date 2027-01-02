---
title: Feedback inbox and votes
description: Signed-in people send ideas, an admin publishes public wording and sets a status, and others vote.
lastVerified: 2027-01-01
paths:
  - packages/feedback/src
  - packages/admin/src/feedback-section.tsx
  - packages/ui/src/components/feedback-widget.tsx
  - packages/admin-kit/src/feedback.ts
  - packages/admin-kit/src/feedback-definition.ts
  - apps/playground/src/routes/feedback.tsx
  - apps/playground/drizzle/0011_feedback.sql
---

## What it does

A signed-in person sends an idea (title, details, optional category) that only admins see. An admin
reads it, writes the public wording, previews it and publishes; status (`open`, `planned`,
`in_progress`, `shipped`, `closed`) is set apart from publishing. Signed-in people add or remove one
vote per published idea. There are no comments, uploads or anonymous submissions.

## How it works

- `feedback()` from `niway-admin-kit/feedback` is the add-on; `/feedback/definition` mounts it on
  another host. Two models: `feedbackItem` and `feedbackVote`. Vote counts are counted vote rows.
- `FeedbackWidget` (`niway-admin-kit/react`) sends `POST /feedback/submit` and reads
  `GET /feedback/public` (20 per page). `AdminPanel` shows the section when `/feedback/config`
  answers, and hides it on 404 or `OPERATION_DENIED`.
- Admin routes: `config`, `list` (`feedback.read`), `publish`, `unpublish` (`feedback.publish`),
  `set-status` (`feedback.status`).
- `POST /feedback/vote` takes the wanted state (`voted: true|false`), so a retry changes nothing.

## Contracts

- `/feedback/public` returns only `id`, public title and body, category, status, vote total and the
  caller's own `voted`. Never the submitted text, the submitter or who voted.
- Submitting and voting need a signed-in person; a machine token gets 401 there.
- Missing or unpublished idea: 404, also when withdrawing a vote. Closed idea: 409.
- `/feedback/submit`, `/public`, `/vote`, `/config` and `/list` are `private, no-store`, refusals
  included.
- Default limits per address: submit 5, vote 30, public list 60 per minute (`rateLimit` option). On
  Better Auth they apply when Better Auth's rate limiting is on.
- Install: generate the schema (`npx auth generate`) and migrate; the migration only adds the two
  tables. Rollback: remove `feedback()` (routes answer 404, panel and widget render nothing), keep
  the tables or drop `feedbackVote` then `feedbackItem` to erase the data.

## Decisions

- **Private until published, with separate public wording.** A submission can hold personal or
  internal detail. _Rejected:_ showing the submitted text with a visibility switch. _Reopen when:_ a
  host wants a community board where authors publish their own words.
- **Publishing and status are independent.** An idea can be planned without being shared. _Rejected:_
  one state field. _Reopen when:_ hosts ask for a roadmap view driven by status alone.
- **A unique `voteKey` (`itemId:userId`) enforces one vote.** A single unique column works on every
  adapter. _Rejected:_ a compound unique index; a counter column. _Reopen when:_ the store port gains
  compound unique constraints, or counting rows is too slow for a page.
- **Closed freezes votes both ways.** The total stays as it was when the idea closed. _Rejected:_
  allowing removal. _Reopen when:_ hosts report people unable to withdraw a vote they need gone.
- **Deleting an account deletes its ideas and votes** (cascade). The host owns accounts and erasure.
  _Rejected:_ keeping anonymous items. _Reopen when:_ a host needs the roadmap to survive deletion.
- **A host section with the id `feedback` wins over the module's**, as with `people`. _Rejected:_
  reserving the id, which breaks existing hosts. _Reopen when:_ a major release.

## Gotchas

- A submit whose response is lost and is retried creates a second private idea; close the duplicate.
- The Convex component (`niway-admin-kit-convex`) does not include feedback.
- The kit sends no notification when an idea arrives or changes status.
- Verify with `bunx vitest run packages/feedback/src packages/admin/src/feedback-section.test.tsx
  apps/playground/src/server/feedback.test.ts`.
