# niway-admin-kit

Opinionated product subsystems every app rebuilds (waitlist, early access, feature flags), shipped as three layers that install together: an admin web panel, migrations and backend logic.

This package is published to public npm, under Apache-2.0.

## Install

```bash
bun add niway-admin-kit
```

Then let the CLI wire an add-on into an app that uses Better Auth (TanStack Start, Next.js or Hono; Drizzle, Prisma or Kysely):

```bash
bunx niway-admin-kit init --yes
bunx niway-admin-kit add waitlist --yes
bunx niway-admin-kit doctor
```

**Coding agents:** follow https://admin-kit.niway.dev/agents/ before editing. The whole documentation as plain text is at https://admin-kit.niway.dev/llms-full.txt.

## Entry points

| Import                                       | What it is                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `niway-admin-kit`                            | Core: ports, host adapter, lifecycle, hooks. Loads without Better Auth installed           |
| `niway-admin-kit/waitlist`                   | Waitlist add-on (Better Auth plugin)                                                       |
| `niway-admin-kit/waitlist/definition`        | Waitlist without Better Auth (experimental): definition, model and service for other hosts |
| `niway-admin-kit/early-access`               | Early-access add-on                                                                        |
| `niway-admin-kit/early-access/definition`    | Early access without Better Auth (experimental)                                            |
| `niway-admin-kit/features`                   | Features add-on: typed flags and Labs opt-in                                               |
| `niway-admin-kit/features/definition`        | Features without Better Auth (experimental)                                                |
| `niway-admin-kit/client`                     | Browser client and Better Auth client plugin                                               |
| `niway-admin-kit/adapters/better-auth`       | Better Auth host: `betterAuthHost`, `toApiError`, `toBetterAuthPlugin` and the ports       |
| `niway-admin-kit/adapters/cloudflare-access` | Cloudflare Access identity (experimental): verifies the Access token with Web Crypto       |
| `niway-admin-kit/adapters/drizzle`           | Drizzle SQLite/D1 store and schema (experimental), needs `drizzle-orm`                     |
| `niway-admin-kit/adapters/hono`              | Hono transport and rate limiters (experimental), needs `hono`                              |
| `niway-admin-kit/adapters/token`             | Named bearer tokens for machines (experimental): `tokenIdentity`, read-only tokens         |
| `niway-admin-kit/providers/captcha`          | Captcha providers (experimental): Turnstile, Better Auth passthrough, test                 |
| `niway-admin-kit/providers/email`            | Email providers (experimental): Resend, Cloudflare, SMTP, memory                           |
| `niway-admin-kit/react`                      | Provider, `WaitlistForm`, `EarlyAccessButton`, `useFeature`                                |
| `niway-admin-kit/admin`                      | Admin panel `AdminPanel`, which also takes your own sections                               |
| `niway-admin-kit/ui`                         | Table, form controls, dialogs and layout for those sections (experimental)                 |
| `niway-admin-kit/admin.css`                  | Precompiled panel stylesheet                                                               |
| `admin-kit` (bin)                            | CLI                                                                                        |

Every peer dependency is optional. Install Better Auth for the add-on plugins (`/waitlist`, `/early-access`, `/features`) and `/adapters/better-auth`; `hono` for `/adapters/hono`; `drizzle-orm` for `/adapters/drizzle`; React for `/react`, `/admin` and `/ui`. Every other entry point loads without them. See the [waitlist guide](https://admin-kit.niway.dev/waitlist/), and [Providers](https://admin-kit.niway.dev/providers/) to run the add-ons without Better Auth.

License: Apache-2.0.
