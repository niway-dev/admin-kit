---
title: Internal notes
description: The People opt-in where the team leaves notes on an account that only people with access to notes can read.
lastVerified: 2027-01-01
paths:
  - packages/people/src/notes.ts
  - packages/people/src/definition.ts
  - packages/people/src/model.ts
  - packages/admin/src/person-notes.tsx
  - packages/admin/src/people-section.tsx
  - apps/playground/drizzle/0009_internal_notes.sql
---

## What it does

With `people({ notes: true })`, a person's drawer in [People](people.md) gets a **Notes** tab where
the team writes plain text about the account. Each note shows its author and time. Only admins whose
role allows reading notes see them. Experimental.

## How it works

1. One model, `peopleNote`: `userId`, `authorId`, `body`, `createdAt`, `updatedAt`, `version`.
2. `GET /people/notes` returns one account's notes, newest first, 20 per page (100 at most).
3. `POST /people/notes/{create,update,delete}` checks the role, that the account exists, then the
   author or moderation rule, then the version.
4. `authorId` comes from the session. Author names are looked up on each read.
5. The tab loads when first opened and keeps its draft while the drawer stays on that account.
6. If the note being edited is no longer on the page after a reload, the typed text stays, read
   only, until it is discarded.
7. The model declares one index, on `userId` and `createdAt`.

## Contracts

- Every note route needs `people.read` and `people.notes.read`. Writing adds `people.notes.write`.
- Only the author edits a note. Deleting takes the author with `people.notes.write`, or anyone with
  `people.notes.moderate`.
- A body is 1 to 4000 characters after trimming, shown as plain text.
- An edit or delete with an old `version` answers 409 `NOTE_CONFLICT`. Deleting a note that is
  already gone answers `{ deleted: false }`.
- A note is found by id and account together: another account's note id is 404.
- Bodies appear only in these routes: not in the account, the activity history, logs or an export.
- Without `notes`, there is no table, route, config field or tab.

## Decisions

- **Notes are opt-in.** _Rejected:_ on by default, which needs a migration on every People host.
  _Reopen when:_ a major release.
- **`authorId` references no account**, so a note outlives its author and reads "Author
  unavailable". _Rejected:_ a cascade, which erases what the team wrote, and an email snapshot,
  which keeps personal data of someone who left. _Reopen when:_ hosts need the name afterwards.
- **A moderator may delete but not edit.** _Rejected:_ editing others' words under their name.
  _Reopen when:_ a host needs redaction that keeps the note.
- **Notes are not in the activity history.** _Rejected:_ an entry per note, which would show that
  text exists to roles that may not read it. _Reopen when:_ an audit trail of note changes is asked
  for.
- **No Markdown, attachments or mentions.** _Rejected:_ rich text, which needs sanitizing and
  storage. _Reopen when:_ a host asks for one of them.

## Gotchas

- Deleting an account in the host deletes the notes about it (the foreign key cascades). Convex has no
  foreign keys: there the host calls `people.api.purgeUser`.
- Without a `permissions` map every admin may read, write and moderate notes. A map with `'*'`
  grants all three.
- Rolling back: remove `notes: true`, then drop `peopleNote`. The notes are lost with the table.
- Verified by `packages/people/src/people.test.ts`, `packages/people/src/definition.test.ts` and
  `packages/admin/src/people-section.test.tsx`.
