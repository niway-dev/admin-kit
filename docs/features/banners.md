---
title: Banners
description: In-app announcements with private drafts, a schedule, an audience and dismissals.
lastVerified: 2027-01-01
paths:
  - packages/banners/src
  - packages/admin/src/banners-section.tsx
  - packages/ui/src/components/banner-slot.tsx
  - packages/ui/src/primitives/banner-view.tsx
  - apps/playground/drizzle/0008_banners.sql
---

## What it does

With `banners()`, an admin writes a short announcement, previews it, publishes or schedules it,
withdraws it and archives it from the panel. The app shows it with `BannerSlot` to the people it
targets, on the pages it targets. Experimental.

## How it works

1. A `banner` row holds `draft` and `published` content as JSON. Saving changes `draft`;
   publishing copies it to `published` and raises `revision`.
2. `GET /banners/active?path=` reads the published banners that are not over, filters them by path
   and audience for the caller, drops that account's dismissals and orders by priority, then newest.
3. The window includes the start and excludes the end. The answer carries the server's time and
   when it next changes, and `BannerSlot` asks again then, on navigation and on tab focus.
4. A segment audience asks People through `wire` (`getSegment`, `isInSegment`).
5. A signed-in dismissal is one `bannerDismissal` row per banner, revision and account. A
   visitor's stays in `localStorage`.

## Contracts

- `banners.read` covers config and list, `banners.edit` create and update, `banners.publish`
  publish, withdraw and archive.
- Writes carry the `version` read; a stale one is 409 `BANNER_CHANGED`.
- Links are a same-origin path or `https://` without credentials. Text is plain. The rule lives in
  `link.ts`, which the slot and the panel's preview apply too.
- Path prefixes and `?path=` refuse whitespace, control characters and backslashes, which a URL
  parser would drop or rewrite.
- Starts and ends are before 2038-01-01, which also stands for "no end": a MySQL `TIMESTAMP`
  stops in January 2038.
- A dismissal is accepted only for the current revision of a published banner; anything else is 404.
- `/banners/config`, `/banners/list` and `/banners/dismiss` are `private, no-store`, refusals
  included.
- A row whose draft no longer parses is listed with `draft: null`, so it can still be rewritten,
  withdrawn or archived.
- A failed load renders nothing; `BannerSlot` asks again on navigation or focus. A failed
  dismissal is said, because the person acted.
- `/banners/active` returns no targeting data and is `Cache-Control: private, no-store`.
- Bounds: 200 banners not archived, 50 published and not over, title 120 and body 500 characters.
  The 50 is approximate: it is counted and then written, so publishes of different banners at the
  same moment can pass it.
- A missing provider, segment or check shows nothing to anyone.
- Without the plugin there are no routes or tables, and the panel has no section.

## Decisions

- **Draft and published content are two columns.** _Rejected:_ editing the live copy, which leaks
  half-written text. _Reopen when:_ hosts need version history.
- **Publishing again is a new revision that everyone sees again.** _Rejected:_ keeping
  dismissals across edits, which hides a changed message. _Reopen when:_ typo fixes annoy people.
- **A segment with a text search cannot target a banner.** The search matches names and emails that
  people choose, and an email may be unverified. _Rejected:_ targeting any segment, which lets a
  sign-up put itself in the audience. _Reopen when:_ segments can require a verified email.
- **Segments come from People through `wire`.** _Rejected:_ a dependency on People, or an audience
  language of its own. _Reopen when:_ a second audience source exists.
- **Times are entered and shown in UTC.** _Rejected:_ each admin's zone, which makes two admins
  read different windows. _Reopen when:_ hosts ask for a configured zone.
- **Preview is drawn in the panel.** _Rejected:_ a server preview that impersonates a member.
  _Reopen when:_ a banner's look depends on server data.

## Gotchas

- `BannerSlot` follows `popstate` and the Navigation API. Pass `path` from your router, and
  `refreshKey` with the user id so a sign-out drops the previous banner.
- A withdrawal reaches an open tab at its next navigation, focus or schedule boundary.
- Unpublished changes are not saved into a publication by someone without `banners.edit`.
- Rolling back: remove `banners()`, then drop `bannerDismissal` and `banner`.
- Verified by `packages/banners/src`, `packages/admin/src/banners-section.test.tsx` and
  `packages/ui/src/components/banner-slot.test.tsx`.
