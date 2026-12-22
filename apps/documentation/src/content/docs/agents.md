---
title: Install with an AI agent
description: A prompt to paste, and the exact steps, choices and checks a coding agent follows to add Admin Kit to an app.
---

## For you: what to paste

```text
Add niway-admin-kit to this project: a waitlist and its admin panel.
Follow https://admin-kit.niway.dev/agents/ and finish only when its
checks pass. Use the database and auth this project already has.
```

Change the first line to what you need: a waitlist, early access to a feature, or feature flags. To teach your agent about the kit once, for every project, install the skill:

```bash
npx skills add niway-dev/admin-kit
```

The documentation is also served as plain text: [`/llms.txt`](/llms.txt) is the index and [`/llms-full.txt`](/llms-full.txt) is everything in one file.

## For the agent: choose the setup

The npm package is **`niway-admin-kit`**. Never install or run a package called `admin-kit`.

Look at the project first, then pick one row. Do not add a second database or a second auth system for the kit.

| The project has                             | Do this                                                         |
| ------------------------------------------- | --------------------------------------------------------------- |
| Better Auth, on any database it supports    | The steps on this page                                          |
| No auth yet, and it needs user accounts     | Set up Better Auth first, then the steps on this page           |
| A Cloudflare Worker behind Access, no users | [The Hono + D1 recipe](/providers/) (experimental, SQLite only) |
| Convex or Firebase as the auth database     | Stop and tell the user: not supported                           |

| The user wants                                       | Add-on                                         |
| ---------------------------------------------------- | ---------------------------------------------- |
| People without an account leave an email and wait    | [`waitlist`](/waitlist/)                       |
| Signed-in users ask for access to a specific feature | [`early-access`](/early-access/)               |
| Turn features on or off for everyone or some people  | [`features`](/features/), installed by hand    |
| Email people when they are approved                  | An `onApprove` hook, see [Email](#email) below |

For a new Cloudflare app with nothing chosen, use D1 and Resend.

## Steps with Better Auth

**First, the admin plugin.** `plugins` of `betterAuth({...})` must contain `admin()` from `better-auth/plugins`, so the kit can tell who is an admin. Add it before running the CLI: it adds columns such as `user.role`, and the CLI generates the schema from the plugins it finds. If your project already declares the Better Auth tables in its own Drizzle schema, add those columns there too (`npx auth generate` prints them).

Then run these from the root of the app. `--yes` is required without a terminal: without it nothing is written.

```bash
bun add niway-admin-kit            # or npm install / pnpm add
bunx niway-admin-kit init --yes
bunx niway-admin-kit add waitlist --yes
bunx niway-admin-kit add early-access --yes   # only if asked for
```

Read the output. A `Manual step` is an edit the CLI could not do safely: make it yourself. Then:

1. **Early access features.** Replace the `new-editor` placeholder in `earlyAccess({ features: [...] })` with the real feature names.
2. **Drizzle schema file.** If your schema had no Better Auth tables, the CLI wrote them to `auth-schema.ts` next to it: include that file in `schema` in `drizzle.config.ts`. If your schema already had them, the CLI printed only the kit's table: paste it into your schema.
3. **Drizzle schema object.** Better Auth must receive every table, or auth and kit requests fail with a `SCHEMA_MISMATCH` error. With an `auth-schema.ts`, merge both files:

   ```ts
   import * as authSchema from './auth-schema'
   import * as schema from './schema'

   export const db = drizzle(client, { schema: { ...schema, ...authSchema } })
   ```

   If `drizzleAdapter(db, { schema })` receives its own `schema`, that one wins: pass it the merged object as well.

4. **Migration.** Create and apply it with the project's own tool: `drizzle-kit generate` and `drizzle-kit migrate`, or `prisma migrate dev`. Ask before applying it to a production database.
5. **First admin.** Set `role = 'admin'` on the owner's user row, in the database. Never through a form or a public endpoint.
6. **Routes.** Keep the generated `/admin` page. Move `<WaitlistForm />` from the generated `/waitlist` page to where the product needs it.

## Check that it works

Start the app, then:

```bash
bunx niway-admin-kit doctor --url http://localhost:3000
```

It is done when all of these are true:

- `doctor` exits 0. It proves the wiring, the migration files and that the admin endpoints reject visitors. It does not open the database.
- Joining the waitlist with a test email shows a `pending` entry in `/admin`.
- Approving that entry works, and any `onApprove` hook ran.
- Someone who is not an admin cannot use `/admin`.
- The project's own type check and tests pass.

Before production, go through the [production checklist](/production-checklist/).

## Email

The kit never sends mail on its own. Pass a provider and send from a hook:

```ts
import { resendEmail } from 'niway-admin-kit/providers/email'
import { waitlist } from 'niway-admin-kit/waitlist'

waitlist({
  email: resendEmail({
    apiKey: process.env.RESEND_API_KEY!,
    defaultFrom: process.env.AUTH_EMAIL_FROM!,
  }),
  hooks: {
    onApprove: async ({ entry }, ctx) => {
      await ctx.email!.send({ to: entry.email, subject: 'You are in', text: 'Welcome aboard.' })
    },
  },
})
```

`resendEmail` is the default choice: a retried hook does not send twice. `cloudflareEmail` and `smtpEmail` have no such protection; see [sending email](/waitlist/#sending-email-with-ctxemail-experimental). The sending domain must be verified with the provider.

## Common failures

| What you see                                    | Cause and fix                                                                                   |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Nothing was written`                           | No terminal and no `--yes`. Run it again with `--yes`                                           |
| `The Better Auth CLI failed`                    | It could not load the auth file. Fix the import it names, then run the `generate` command shown |
| `403 Invalid origin`                            | The app's origin and port are missing from `trustedOrigins`                                     |
| The admin page says you are not an admin        | The user's `role` in the database is not `admin`, or `admin()` is missing from `plugins`        |
| Type errors on the new routes in TanStack Start | The route tree is stale. Start the dev server or build once                                     |
