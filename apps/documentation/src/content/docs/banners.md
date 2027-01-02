---
title: Banners
description: Announce something inside your app, to the people and pages you choose, between the times you choose.
---

Banners are short in-app announcements. An admin writes one in the panel, previews it, and
publishes or schedules it; your app shows it with one component. It is experimental.

## Install it

```ts
import { banners } from 'niway-admin-kit/banners'

export const auth = betterAuth({
  plugins: [admin(), banners()],
})
```

Then add its two tables with your usual migration: run `npx auth generate` and apply what it
writes. For Drizzle that is `drizzle-kit generate` followed by `drizzle-kit migrate`. The
`banner` table holds each announcement and `bannerDismissal` records who closed which.

To roll back, remove `banners()` from your plugins and deploy, then drop `bannerDismissal` and
`banner`, in that order. Nothing else changes: no other table refers to them.

## Show them

```tsx
import { AdminKitProvider, BannerSlot } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'

;<AdminKitProvider client={client}>
  <BannerSlot path={pathname} refreshKey={session?.user.id ?? ''} />
</AdminKitProvider>
```

- `path` is your router's pathname. Without it the slot reads the address bar, and follows it
  only in browsers with the Navigation API.
- `refreshKey` should change on sign-in and sign-out, so nobody sees the previous person's banner.

The slot shows the highest-priority banner for this visitor and page. It refreshes when a banner
starts or ends and when the tab comes back into view. The close button, or Escape inside the
banner, dismisses it: for a signed-in person on their account, for a visitor in that browser.
If banners cannot be loaded the slot shows nothing and asks again on the next navigation or when
the tab comes back; only a dismissal that fails is reported.

## Write one

Open **Banners** in the admin panel and choose **New banner**.

| Field    | What it does                                                           |
| -------- | ---------------------------------------------------------------------- |
| Title    | Up to 120 characters.                                                  |
| Message  | Plain text, up to 500 characters.                                      |
| Link     | Optional. A path such as `/editor`, or an `https://` URL.              |
| Tone     | Information, success, warning or critical.                             |
| Audience | Everyone, signed-in people, signed-out visitors, or a saved segment.   |
| Starts   | UTC, before 2038. Empty means as soon as you publish. Included.        |
| Ends     | UTC, before 2038. Empty means until you withdraw it. Not included.     |
| Pages    | Path prefixes, one per line. `/docs` covers `/docs/api`, not `/docsx`. |
| Priority | 0 to 100. Ties go to the newest banner.                                |

Write a path as the browser shows it: a space is `%20`.

A banner is a **draft** until you publish it. Edits to a published banner stay private until you
publish again, and everyone sees a new publication, including those who closed the last one.
**Withdraw** takes it down; **Archive** also removes it from the list, for good. A tab that is
already open learns of a withdrawal on its next navigation or when it comes back into view.

## Target a segment

Install [People](/people/) with `tags: true` and choose a saved segment as the audience. Someone
the segment does not include never receives the banner.

A segment with a **text search cannot be used**: the search matches names and email addresses that
people choose themselves, and an address may be unverified. Build the audience from tags. If a
segment is deleted or gains a search after you publish, the banner shows to nobody.

Without People, the other audiences work as described.

## Who may do what

With [action permissions](/action-permissions/), `banners.read` opens the section, `banners.edit`
writes drafts and `banners.publish` publishes, withdraws and archives.

## Without Better Auth

`bannersDefinition` from `niway-admin-kit/banners/definition` gives you the routes and models for
another [host](/providers/).

## Limits

There can be 200 banners that are not archived and 50 published ones that have not ended. There is
no rich text, experiment or analytics.
