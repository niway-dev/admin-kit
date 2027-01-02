# niway-admin-kit

Admin Kit gives your app an admin panel for managing users, invitations, waitlists, and early access. Choose the modules you need. Each comes with backend logic and migrations. The tables go in your app's own database, or the kit runs next to your app as a [separate service](https://admin-kit.niway.dev/where-data-lives/).

- [People](https://admin-kit.niway.dev/people/) (experimental): your app's accounts and invitations. Installed by hand.
- [Banners](https://admin-kit.niway.dev/banners/) (experimental): announcements your admins draft, schedule and withdraw, shown by `BannerSlot`. Installed by hand.
- [Waitlist](https://admin-kit.niway.dev/waitlist/): signup form, review and approval.
- [Early access](https://admin-kit.niway.dev/early-access/): requests, grants and revocation per feature.
- [Feature flags](https://admin-kit.niway.dev/features/): flags declared in code. Installed by hand.
- [Feedback](https://admin-kit.niway.dev/feedback/): ideas from signed-in people, moderated publishing and votes. Installed by hand.

This package is published to public npm, under Apache-2.0.

## Install

```bash
bun add niway-admin-kit
```

Then let the CLI wire the waitlist or early access into an app that uses Better Auth (TanStack Start, Next.js or Hono; Drizzle, Prisma or Kysely). In a Convex app the same commands register the component and print the wiring:

```bash
bunx niway-admin-kit init --yes
bunx niway-admin-kit add waitlist --yes
bunx niway-admin-kit doctor
```

**On Convex?** Install the [`niway-admin-kit-convex`](https://www.npmjs.com/package/niway-admin-kit-convex) component (experimental), or put the tables in your own schema with `niway-admin-kit/adapters/convex`: https://admin-kit.niway.dev/convex/.

**On Firebase or another backend?** Run the kit next to your app as a separate service: https://admin-kit.niway.dev/where-data-lives/.

**Coding agents:** follow https://admin-kit.niway.dev/agents/ before editing. The whole documentation as plain text is at https://admin-kit.niway.dev/llms-full.txt.

## Operate from the terminal

With `ADMIN_KIT_URL` and `ADMIN_KIT_TOKEN` set, the CLI lists and decides entries through your app's admin API, never its database:

```bash
bunx niway-admin-kit waitlist list --status pending --json
bunx niway-admin-kit waitlist approve <id>
```

`bunx --bun niway-admin-kit up` starts a throwaway admin panel and API on a SQLite file, on `127.0.0.1`, with no app and no deploy. It needs Bun. See the [CLI guide](https://admin-kit.niway.dev/cli/).

## Machine access on Better Auth (experimental)

`waitlist()`, `earlyAccess()`, `features()`, `people()` and `feedback()` take an `identity`. Put a token in front of the Better Auth session and the operator CLI, a script or an agent can call the admin API with `Authorization: Bearer`, without signing in:

```ts
import { composeIdentity } from 'niway-admin-kit'
import { betterAuthIdentity, type BetterAuthCtx } from 'niway-admin-kit/adapters/better-auth'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'

const identity = composeIdentity([
  tokenIdentity<BetterAuthCtx>({
    tokens: [{ name: 'ops-agent', token: process.env.ADMIN_KIT_TOKEN! }],
    request: (ctx) => ctx.request,
  }),
  betterAuthIdentity,
])

// waitlist({ identity }), earlyAccess({ features, identity }), features({ registry, identity })
```

- A token must be at least 32 characters, and the app fails at startup otherwise, so add the token identity only when the variable is set.
- A token user has the role `admin`. If your admin check expects another role, pass `role` to `tokenIdentity`. A check by user id or by a column of the user table does not match a token user, which has no row there.
- The token is checked before the session, also with Better Auth's `bearer()` plugin, which keeps working for session tokens.
- A token is a machine, not a person, so it works on admin routes only. Routes for the signed-in person (early-access request and status, Labs) answer 401 to it, and `/features/me` answers it as a signed-out caller. This also holds when the request carries a session: a valid token comes first.
- A refused token is not an error: an unknown token, or a `readOnly` token on a POST, falls through to the next provider. Such a request is still accepted if it also carries an admin session.

## Entry points

| Import                                       | What it is                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `niway-admin-kit`                            | Core: ports, host adapter, lifecycle, hooks. Loads without Better Auth installed                  |
| `niway-admin-kit/waitlist`                   | Waitlist add-on (Better Auth plugin)                                                              |
| `niway-admin-kit/waitlist/definition`        | Waitlist without Better Auth (experimental): definition, model and service for other hosts        |
| `niway-admin-kit/early-access`               | Early-access add-on                                                                               |
| `niway-admin-kit/early-access/definition`    | Early access without Better Auth (experimental)                                                   |
| `niway-admin-kit/features`                   | Features add-on: typed flags and Labs opt-in                                                      |
| `niway-admin-kit/features/definition`        | Features without Better Auth (experimental)                                                       |
| `niway-admin-kit/people`                     | People add-on (experimental): accounts, optional invitations, host slots                          |
| `niway-admin-kit/people/definition`          | People without Better Auth (experimental)                                                         |
| `niway-admin-kit/banners`                    | Banners add-on (experimental): in-app announcements with drafts, schedules and audiences          |
| `niway-admin-kit/banners/definition`         | Banners without Better Auth (experimental)                                                        |
| `niway-admin-kit/feedback`                   | Feedback add-on: moderated inbox and votes                                                        |
| `niway-admin-kit/feedback/definition`        | Feedback without Better Auth (experimental)                                                       |
| `niway-admin-kit/client`                     | Browser client and Better Auth client plugin                                                      |
| `niway-admin-kit/adapters/better-auth`       | Better Auth host: `betterAuthHost`, `toApiError`, `toBetterAuthPlugin` and the ports              |
| `niway-admin-kit/adapters/cloudflare-access` | Cloudflare Access identity (experimental): verifies the Access token with Web Crypto              |
| `niway-admin-kit/adapters/convex`            | Convex schema, store and HTTP routes (experimental), no `convex` import                           |
| `niway-admin-kit/adapters/drizzle`           | Drizzle SQLite/D1 store and schema (experimental), needs `drizzle-orm`                            |
| `niway-admin-kit/adapters/hono`              | Hono transport and rate limiters (experimental), needs `hono`                                     |
| `niway-admin-kit/adapters/token`             | Named bearer tokens for machines (experimental): `tokenIdentity`, read-only tokens                |
| `niway-admin-kit/providers/captcha`          | Captcha providers (experimental): Turnstile, Better Auth passthrough, test                        |
| `niway-admin-kit/providers/email`            | Email providers (experimental): Resend, Cloudflare, SMTP, memory                                  |
| `niway-admin-kit/react`                      | Provider, `WaitlistForm`, `WaitlistReferral`, `EarlyAccessButton`, `FeedbackWidget`, `useFeature` |
| `niway-admin-kit/admin`                      | Admin panel `AdminPanel`, which also takes your own sections                                      |
| `niway-admin-kit/ui`                         | Table, form controls, dialogs and layout for those sections (experimental)                        |
| `niway-admin-kit/admin.css`                  | Precompiled panel stylesheet                                                                      |
| `admin-kit` (bin)                            | CLI                                                                                               |

Every peer dependency is optional. Install Better Auth for the add-on plugins (`/waitlist`, `/early-access`, `/features`, `/people`, `/banners`, `/feedback`) and `/adapters/better-auth`; `hono` for `/adapters/hono`; `drizzle-orm` for `/adapters/drizzle`; React for `/react`, `/admin` and `/ui`. Every other entry point loads without them. See the [waitlist guide](https://admin-kit.niway.dev/waitlist/), and [Providers](https://admin-kit.niway.dev/providers/) to run the add-ons without Better Auth.

License: Apache-2.0.
