---
title: Feedback
description: Let signed-in people send ideas and vote on the ones you share.
---

Collect ideas from the people who use your app, share the ones you choose and see how many people
want each one.

A submission starts **private**. You read it in the [admin panel](/admin-panel/), write the words
everyone will see, preview them and publish. Your internal text, who sent it and who voted are
never public. There are no comments, file uploads or anonymous submissions.

## Install

The CLI does not add Feedback yet, so install it by hand. Start from an app where
[Better Auth and the kit are set up](/getting-started/), then add `feedback()` from
`niway-admin-kit/feedback`:

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { feedback } from 'niway-admin-kit/feedback'

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: /* your adapter */,
  emailAndPassword: { enabled: true },
  plugins: [admin(), feedback({ categories: ['Data', 'Editor'] })],
})
```

`categories` is optional. Without it, the form has no category field.

Then:

1. **Schema and migration.** Two tables, `feedbackItem` and `feedbackVote`. Generate the schema
   with `npx auth generate`, add it to the schema you pass to Better Auth, and migrate with your
   own tool.
2. **Form and votes.** Put `FeedbackWidget` on a page:

   ```tsx
   import { AdminKitProvider, FeedbackWidget } from 'niway-admin-kit/react'
   import { createAdminKitClient } from 'niway-admin-kit/client'
   import 'niway-admin-kit/admin.css'

   const client = createAdminKitClient()

   export function Ideas() {
     return (
       <AdminKitProvider client={client}>
         <FeedbackWidget />
       </AdminKitProvider>
     )
   }
   ```

3. **Panel.** Nothing to add: [`AdminPanel`](/admin-panel/) shows the Feedback section once the
   backend has the plugin. If you already have a section of your own with the id `feedback`, yours
   stays.

## From an idea to a shipped one

1. Ada, signed in, sends “Export as CSV”. It is private.
2. You open it, choose **Publish…**, write the public title and description, preview and publish.
3. Bob votes. Voting twice still counts once, and **Remove vote** takes it back.
4. You set the status to **Shipped**.

Status (`open`, `planned`, `in progress`, `shipped`, `closed`) is separate from publishing, so you
can plan an idea without sharing it. A closed idea keeps its votes and refuses new vote changes.
**Unpublish** takes it off the public list and keeps its votes for when you publish again. A status
is information, not a delivery promise.

## Protect the form

Submitting and voting need a signed-in person. Each address is limited to 5 submissions and 30
votes per minute when Better Auth's rate limiting is on, which is its default in production. Change
the limits with `rateLimit`:

```ts
feedback({ rateLimit: { submit: { max: 3, window: 60 }, vote: { max: 20 } } })
```

A hidden honeypot field (`website`) catches simple bots. If you rename it with `honeypotField`,
pass the same name to `<FeedbackWidget honeypotField="…" />`.

For a captcha, add `/feedback/submit` to the `endpoints` of Better Auth's `captcha()` plugin, or
pass a [captcha provider](/providers/) as `feedback({ captcha })`, which is experimental. Use one of
the two. The widget's `renderCaptcha` prop shows your challenge, as on the
[waitlist](/waitlist/).

## Limit who can moderate

With [`permissions`](/action-permissions/), reading the inbox, publishing and changing the status
are three operations: `feedback.read`, `feedback.publish` and `feedback.status`.

## Turn it off

Remove `feedback()` from your auth config. Its routes answer 404, the panel drops the section and
the widget renders nothing. The two tables stay, and adding the plugin again brings the ideas back.
To erase the data, drop `feedbackVote` and then `feedbackItem`.

Deleting an account also deletes the ideas it sent and its votes.

## Without Better Auth

`niway-admin-kit/feedback/definition` (experimental) is the same add-on for another host.
[Providers](/providers/) shows how a host mounts a definition. The Convex component does not
include Feedback.
