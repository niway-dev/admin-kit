---
title: Waitlist
description: The waitlist add-on - model, endpoints, lifecycle, hooks and backend customization.
---

The waitlist is a Better Auth server plugin. It adds one model to your own database, a set of
endpoints under `/api/auth/waitlist/*`, and a trigger that completes an entry when the person
signs up. Everything is customized in the backend; the panel renders what the backend declares.

## Install

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { waitlist } from 'niway-admin-kit/waitlist'

export const auth = betterAuth({
  // ...
  plugins: [admin(), waitlist()],
})
```

Then generate the schema with the Better Auth CLI (`npx auth generate`, or `npx auth migrate`).
The CLI honors the custom names below. `admin()` is only needed for the default admin check.

Browser side:

```ts
import { createAuthClient } from 'better-auth/react'
import { waitlistClient } from 'niway-admin-kit/client'

export const authClient = createAuthClient({ plugins: [waitlistClient()] })
await authClient.waitlist.join({ email: 'ada@example.com', source: 'landing' })
```

## Lifecycle

```
pending -> approved | rejected
approved -> completed
```

- Only a `pending` entry can be approved or rejected. Deciding an entry twice is a `409`.
- An entry completes when a user with the same **verified** email exists **and** the entry is
  `approved`. The entry then stores the user's id and `onComplete` fires. This happens at sign-up
  when the email arrives verified (OAuth), or when the person follows Better Auth's verification
  link.
- If the person has a verified account while still `pending` or `rejected`, the entry links to the
  user but its status does not change and no hook fires.
- An unverified email is only a claim: anyone can sign up with an invitee's address. Until the
  email is verified the kit neither links nor completes the entry. Configure
  [email verification](https://www.better-auth.com/docs/concepts/email#email-verification) (for
  example `emailVerification.sendOnSignUp`), or the entries of email/password users never
  complete. `requireVerifiedEmail: false` restores the old behaviour; use it only when every
  account's email is trusted some other way.

## Endpoints

| Route                         | Who    | What                                                                |
| ----------------------------- | ------ | ------------------------------------------------------------------- |
| `POST /waitlist/join`         | public | Idempotent per normalized email. Always `{ ok: true }`              |
| `GET /waitlist/status`        | owner  | `?token=` from the join email, or the signed-in user's own          |
| `GET /waitlist/fields`        | public | Labels and types of `additionalFields`, for the join form           |
| `GET /waitlist/config`        | admin  | Declared fields and actions, and `maxBatchSize`, for the panel      |
| `GET /waitlist/list`          | admin  | Filter, search, sort and paginate; `?hookStatus=failed`             |
| `GET /waitlist/stats`         | admin  | Totals per status                                                   |
| `POST /waitlist/approve`      | admin  | `{ id }`; `hookError` when the hook failed                          |
| `POST /waitlist/reject`       | admin  | `{ id }`; `hookError` when the hook failed                          |
| `POST /waitlist/bulk-approve` | admin  | `{ ids }`, reports `updated`, `skipped`, `notFound`, `hookFailures` |
| `POST /waitlist/bulk-reject`  | admin  | `{ ids }`                                                           |
| `POST /waitlist/run-action`   | admin  | `{ actionId, ids }`                                                 |
| `POST /waitlist/retry-hook`   | admin  | `{ ids }`: runs each entry's failed latest hook again               |

Every request that takes `ids` (the bulk decisions, `run-action`, `retry-hook`) carries at most
`maxBatchSize` of them, 100 by default; a longer list gets a `400`. Each id costs a few sequential
database queries, so the cap keeps one request short on serverless hosts. Set
`waitlist({ maxBatchSize })` to any integer from 1 to 500; anything else fails at startup. The
panel reads it from `/config` and sends a larger selection as several requests, one after another,
then reports the total once. If one of them fails, the earlier ones are already applied and the
panel reports both.

### Who can see an entry

The public endpoints never reveal who is on the list. `join` answers `{ ok: true }` whether the
email is new, already on the list (in any status) or caught by the honeypot. `status` does not take
an email: it answers only someone who proved they own one.

- **With the token from `onJoin`.** `onJoin` receives a `statusToken`, signed with your Better Auth
  secret and valid for 30 days (`statusTokenExpiresIn`, in seconds). Email a link that carries it;
  the page calls `authClient.waitlist.status({ query: { token } })` and gets
  `{ email, status, position }`. An invalid or expired token is a `400`.
- **Signed in.** Without a token, `status` answers the signed-in user about their own email, once
  that email is verified (`403` before, unless `requireVerifiedEmail: false`), and `401` without a
  session.

Admin endpoints answer `401` without a session and `403` for a signed-in non-admin. By default an
admin is a user listed in the `admin` plugin's `adminUserIds`, or whose `role` contains one of
`adminRoles` (the kit option, else the `admin` plugin's `adminRoles`, else `admin`). The check
re-reads the session and the user row on every admin request, so a demoted admin loses access
at once even with `session.cookieCache` on. Replace the rule with `isAdmin: ({ user }) => ...`.

## Customize in the backend

```ts
waitlist({
  // Rename the table and columns. The API shape does not change.
  schema: { waitlistEntry: { modelName: 'early_list', fields: { email: 'email_address' } } },

  // Extra typed fields: validated on join, stored, passed to hooks, listed in the panel.
  additionalFields: {
    plan: { type: ['free', 'pro'], required: true },
    company: { type: 'string', label: 'Company' },
    orgId: { type: 'string', references: { model: 'organization' } },
  },

  hooks: {
    onJoin: ({ entry, statusToken }) => sendConfirmation(entry.email, statusToken),
    onApprove: ({ entry, actor }) => sendInvite(entry.email),
    onReject: ({ entry, actor }) => {},
    onComplete: ({ entry, user }) => {},
  },

  // Rendered by the panel as buttons. `bulk` allows a multi-selection.
  actions: [{ id: 'send-reminder', label: 'Send reminder', bulk: true, handler: (entry) => {} }],
})
```

Field types are `string`, `number`, `boolean`, `date`, or a list of strings for an enum.
`references` points a field at a host model id. The default `onDelete` is `set null` for an
optional field and `cascade` for a required one. A required field with `onDelete: 'set null'` is
rejected when the plugin is created, because a NOT NULL column cannot be nulled. A model cannot
reference the same host model twice, and `user` is already taken by `userId`: Better Auth's Prisma
generator writes no relation name, so two references would produce an invalid schema. Store the
id as a plain field instead.

### Server-only fields and `ctx.patch()`

`input: false` makes a field server-only state that the operator sees but the public cannot set,
such as when an invite was sent or why it failed:

```ts
waitlist({
  additionalFields: {
    inviteSentAt: { type: 'date', input: false, label: 'Invite sent' },
    lastError: { type: 'string', input: false },
  },
  hooks: {
    async onApprove({ entry }, ctx) {
      try {
        await sendInvite(entry.email)
        await ctx.patch({ inviteSentAt: new Date(), lastError: null })
      } catch (error) {
        // A string field holds at most 2000 characters; a longer patch throws.
        await ctx.patch({ lastError: String(error).slice(0, 1000) })
        throw error
      }
    },
  },
})
```

- `POST /waitlist/join` answers `400` when a server-only field is sent, and `GET /waitlist/fields`
  leaves it out, so `<WaitlistForm />` renders no input for it. The panel lists it as a column, in
  the detail drawer and in the CSV export.
- A server-only field cannot be `required`: the public join creates the entry and could never fill
  it. The plugin refuses that combination when it is created.
- Every hook and admin action gets `ctx.patch(values)`, which writes to the entry the hook or
  action runs for. It accepts only names declared in `additionalFields` (server-only or not),
  validates each value like the field's type (a string holds at most 2000 characters), and `null`
  clears an optional field; a required one refuses it. It refuses the
  kit's own columns (`status`, `email`, `id`...): those move only through the lifecycle.
- The `entry` a hook receives is the row before the patch.

### Table names and indexes

The model key is `waitlistEntry`. The physical table name depends on the generator:

| Generator                                        | Table name       |
| ------------------------------------------------ | ---------------- |
| `npx auth generate` for Drizzle and for Prisma   | `waitlist_entry` |
| `npx auth migrate` (Kysely) and the test harness | `waitlistEntry`  |
| `schema.waitlistEntry.modelName`                 | your own name    |

The plugin declares indexes for what the panel filters and sorts by: `(status, position)`,
`position`, `source`, `locale`, `userId`, `createdAt` and `decidedAt` (plus the unique `email`).
They are part of the generated schema. If you maintain the schema by hand, copy them from the
generated output. `stats` runs one indexed `COUNT` per status in parallel, because Better Auth's
adapter has no grouped query.

### Hooks

- Each hook fires **once** per transition, even when two admins decide the same entry at once: the
  status check is part of the database update.
- A hook runs after the transition is saved. If it throws, the error is logged, the transition
  stays, and the outcome is recorded on the entry (below). The kit never retries on its own.
- Email sending is the host's job; the kit has no mailer.

### Failed hooks and retry

Every hook run is recorded on the entry, in five server-only columns: `lastHookName`,
`lastHookStatus` (`ok` or `failed`), `lastHookError` (one line, at most 500 characters, no stack
trace), `lastHookAt` and `lastHookAttempts`. They hold the **latest** run only. A single approve or
reject answers `hookError` when its hook failed, a bulk call lists `hookFailures`, and the panel
shows a warning, badges the row and offers **Retry hook** in its drawer.

`POST /waitlist/retry-hook` runs the failed hook again without moving the status:

- Only an entry whose latest hook failed is retried, and only while it is still in the status that
  hook announced: `onReject` only while `rejected`, `onComplete` only while `completed`.
- Two operators retrying at once run the hook once; the second gets `Another retry is running`.
  A claim left by a process that died mid-hook expires after 10 minutes.
- A failure that can no longer be retried (the entry moved on through a transition with no hook of
  its own) is cleared, so the panel does not badge what nobody can act on.
- A retried `onJoin` gets a freshly signed `statusToken`; a retried `onComplete` reads the linked
  user again. A retried `onApprove` or `onReject` gets the retrying admin as `actor`.

The error message is stored as the hook threw it, on one line. Throw messages that are safe to
keep in the database and show to admins: no API keys or tokenized URLs.

The second argument of a hook carries `ctx.event`: `{ id, hook, attempt, isRetry }`. `event.id` is
`waitlist:<entryId>:<hook>:<transition time in ms>`. It is the same on the first run and on every
retry of it, so pass it as the idempotency key of the upstream call (an email provider's
`Idempotency-Key`, a queue message id). A hook with several steps records each finished step with
`ctx.patch()` and skips it on the retry:

```ts
onApprove: async ({ entry }, ctx) => {
  if (!entry.inviteSentAt) {
    await mail.send(invite(entry), { idempotencyKey: ctx.event!.id })
    await ctx.patch({ inviteSentAt: new Date() })
  }
  await crm.upsert(entry.email) // throws? the retry skips the invite
},
```

When the waitlist runs apart from the app people sign up to, use `onApprove` to tell that app: see [Where the data lives](/where-data-lives/).

### Sending email with `ctx.email` (experimental)

Pass an email provider and hooks get it as `ctx.email`. In a lifecycle hook, a message without an
`idempotencyKey` gets `event.id` as its key (the second message of the same run gets
`<event.id>:2`, and so on), so a retry sends nothing twice through a provider that honours the key:

```ts
import { resendEmail } from 'niway-admin-kit/providers/email'

waitlist({
  email: resendEmail({ apiKey: env.RESEND_API_KEY, defaultFrom: 'team@example.com' }),
  hooks: {
    onApprove: async ({ entry }, ctx) => {
      await ctx.email!.send({ to: entry.email, subject: 'You are in', text: invite(entry) })
    },
  },
})
```

The providers are `resendEmail` (honours the key), `cloudflareEmail` for a Workers `send_email`
binding and `smtpEmail` for a host transport such as Nodemailer (neither has an idempotency key,
so record what you sent with `ctx.patch()`), and `memoryEmail` for tests. Each provider gives up
after 10 seconds (`timeoutMs`), because hooks run inside the request.

A retry must build the same message. Resend refuses a reused key with a different body (it answers
409), and `memoryEmail` throws in the same case so a test catches it. A body that changes on every
run, such as one with a freshly signed link, needs its own `idempotencyKey` or a record in
`ctx.patch()`.

The same `email` option exists on `earlyAccess()` (with the same default keys) and on
`features()`, whose hooks have no event id and get no default key.

The columns are part of the generated schema. A host with an existing table adds them with a
migration; the playground's `drizzle/0005_hook_outcomes.sql` is an example.

### Sending mail from `onJoin` safely

`join` is public, so anyone can submit anyone's address. If `onJoin` sends mail, your domain mails
whatever addresses a stranger types. Keep it a double opt-in confirmation, never a newsletter:

- `onJoin` fires **once per email, ever**: joining again with the same address fires nothing, so
  one address gets at most one message from the waitlist.
- Send a fixed template whose only variable is the link with `statusToken`. Never echo
  `additionalFields` or `source` into the mail: they are attacker-controlled text.
- Treat the address as unconfirmed until the link is opened. Your confirmation page (or a server
  route calling `auth.api.waitlistStatus({ query: { token } })`) is the proof; record it in your
  own data if you need it, and only then send anything else.
- Keep the rate limits below on, and see the production checklist for the proxy setup they need.

## Referrals with ranking (experimental)

Off by default. Turned on, every entry gets an opaque share code, and a person who gets someone to
join through their link and verify their email earns one credit.

```ts
waitlist({ referrals: true })
```

### Migrate first

The option adds four optional columns to `waitlistEntry` (`referralCode`, `referrerId`,
`referralCount`, `referralCreditedAt`), unique on `referralCode`, with indexes on `referrerId` and
`(status, referralCount, position)`. Run `npx auth migrate`, or `npx auth generate` and your own
migration, **before** deploying with the option on. The playground's
`drizzle/0012_waitlist_referrals.sql` is an example. A host that maintains its schema by hand, such
as one on Hono and Drizzle, copies them from `buildModels(additionalFields, { referrals: true })`.

Existing rows keep their position and count as zero. Each gets its code the first time its owner
asks for their status.

With the option on, `referralCode`, `referrerId`, `referralCount`, `referralCreditedAt` and
`referral` can no longer be names of `additionalFields` or of the honeypot field.

**Rollback:** turn the option off. The columns stay and nothing reads them. To remove them, drop the
three indexes and then the columns; the recorded referrals are lost.

### The join link and the status page

Build the link from the code, read `ref` on your join page and pass it to the form:

```tsx
import { WaitlistForm, WaitlistReferral } from 'niway-admin-kit/react'

// /waitlist?ref=<code>
<WaitlistForm referral={ref} />

// The page the confirmation email links to: /waitlist?token=<statusToken>
<WaitlistReferral token={token} shareUrl={(code) => `https://example.com/waitlist?ref=${code}`} />
```

Both go inside the kit's provider, like the other React components. Without `token`,
`WaitlistReferral` asks for the signed-in user's own status. With your own client, send
`join({ email, referral })` and read `referral: { code, verifiedReferrals, rank }` from `status`.

### What counts

- Only the join that puts an email on the list can name a referrer. Joining again changes nothing.
- The credit is given when an account with the referred email is **verified**, whether or not the
  entry is approved, and even with `requireVerifiedEmail: false`. It is given once per referred
  entry.
- A code that is unknown or malformed, your own email, and your own account under another address
  earn nothing. `join` answers `{ ok: true }` in every case.

### Rank

The eligible population is the **pending** entries. They are ordered by verified referrals, most
first, then by position, and entries with the same of both share a rank. Approved, rejected and
completed entries have no rank. `position` never changes.

The panel shows a **Referral rank** tab beside the queue. The same data is
`GET /waitlist/list?sortBy=rank`, admin only: each row carries `referralRank`, search, source and
locale filter the rows without changing the ranks, and a `status` other than `pending` is refused
with a 400. There is no public leaderboard.

### Limits

- A second address of the same person, plus-addresses included, looks like another person.
- Someone can join another person's address with their own code first, and is credited if the owner
  later verifies it. Treat a rank as a signal to order invites, not as proof worth paying for.
- Credits are given when a user is created or updated. Someone whose account was already verified
  when they joined through a link counts at their account's next update.
- The Convex component package does not support referrals.

## Anti-abuse

- **Honeypot:** a hidden form field (`website` by default, `honeypotField` to rename). A request
  that fills it gets a normal-looking success, and nothing is stored or fired. The name is not
  published by `/waitlist/fields`; if you rename it, pass the same name to
  `<WaitlistForm honeypotField="..." />`.
- **Rate limit:** `/waitlist/join` allows 5 requests per minute per IP and `/waitlist/status` 30.
  Change them with `rateLimit: { join: { window, max } }`, or turn them off with `rateLimit: false`.
  Better Auth's limiter only runs when the host enables it (`rateLimit: { enabled: true }`, on by
  default in production).
- **Email normalization:** trimmed and lowercased. `+tags` and dots are kept on purpose.
- **Captcha:** see below.

### Captcha (experimental)

The server side is Better Auth's `captcha()` plugin with `/waitlist/join` in its `endpoints`. It
reads the token from the `x-captcha-response` header. `<WaitlistForm />` sends that header when you
give it a token, either from a widget you render or from the page:

```tsx
import { Turnstile } from '@marsidev/react-turnstile' // any widget works; the kit ships none

<WaitlistForm
  renderCaptcha={({ onToken, attempt }) => (
    <Turnstile key={attempt} siteKey={SITE_KEY} onSuccess={onToken} onExpire={() => onToken(null)} />
  )}
/>
```

Tokens are single-use, so after every submit the form forgets the token and bumps `attempt`; using
it as the widget's `key` gets a fresh challenge. Submitting without a token shows an error and
sends nothing. A token you pass as `captchaToken` is not forgotten by the form, so give it a new one
after each submit. With your own client, pass it as `client.waitlist.join(body, { captchaToken })`.

`niway-admin-kit/providers/captcha` has `turnstileCaptcha({ secretKey })`, which verifies tokens
with `fetch` only and fails closed, plus `betterAuthCaptchaPassthrough()` and `testCaptcha()`. To
let the kit verify instead of Better Auth's `captcha()` plugin, pass one as the experimental
`captcha` option:

```ts
import { turnstileCaptcha } from 'niway-admin-kit/providers/captcha'

waitlist({ captcha: turnstileCaptcha({ secretKey: env.TURNSTILE_SECRET_KEY }) })
```

Only the join route is checked, and the token must come in the `x-captcha-response` header (the
form sends it there). Use one verifier: if Better Auth's `captcha()` plugin already covers
`/waitlist/join`, leave `captcha` out or pass `betterAuthCaptchaPassthrough()`, so a token is
never verified twice.

`position` is the order people joined (max position + 1). Two simultaneous joins can get the same
number, so treat it as informational, not as a unique key.
