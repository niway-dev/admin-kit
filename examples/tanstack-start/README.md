# TanStack Start example: a real app on the packed kit

A small TanStack Start app (SQLite through libSQL, Drizzle, Better Auth) that
uses `@niway/admin-kit` the way an outside developer would: **installed from
the packed tarball**, never from the workspace sources. It lives outside the
root workspaces on purpose, with its own `package.json`, `tsconfig.json` and
real version ranges, so a broken `exports` map, a file missing from the
tarball or an unresolved `catalog:` range fails here instead of in a customer's
project.

It has sign up, sign in and sign out, a home page with the public
`WaitlistForm` and an early-access gated area (`EarlyAccessButton`,
`useEarlyAccess`), and `/admin` mounting `AdminPanel`.

The example installs the kit from a freshly packed tarball, so it always runs
the code in this checkout rather than the last published version.

TanStack versions are pinned exactly: 1.169 broke `vite build`, and the example has no lockfile.

## Run it

From a fresh clone, at the repository root:

```bash
bun install                  # the monorepo (needed to build the kit)
bun run example:install      # builds the kit, packs it, installs the example from the tarball

cd examples/tanstack-start
bun run dev                  # http://localhost:3100, applies the migrations on first request
bun run seed                 # optional: demo data for the admin panel
```

`example:install` writes `vendor/niway-admin-kit.tgz` (gitignored) and runs
`bun install` here. Run it again after every change to the kit.

Production build:

```bash
BETTER_AUTH_SECRET=$(openssl rand -base64 32) bun run build && bun run start
```

With the server running, `bun run smoke` walks the whole loop over HTTP.

**Port 3100, strict.** The playground owns 3000. `vite.config.ts` sets
`strictPort`, so a busy port is an error instead of a silent hop to another
port, which would look like an auth or cookie bug (the auth base URL and the
trusted origin are tied to `http://localhost:3100`).

## Environment

No `.env` is needed in development. Copy `.env.example` to change a value.

| Variable             | Default                 | What                                                                      |
| -------------------- | ----------------------- | ------------------------------------------------------------------------- |
| `BETTER_AUTH_URL`    | `http://localhost:3100` | Origin of the app. Also the only trusted origin                           |
| `BETTER_AUTH_SECRET` | a throwaway dev secret  | Signs sessions. **Required** when `NODE_ENV=production`; refused if unset |
| `DATABASE_URL`       | `file:./local.db`       | libSQL URL of the database                                                |

## Scripts

| Script                    | What                                                               |
| ------------------------- | ------------------------------------------------------------------ |
| `dev` / `build` / `start` | Vite dev server, production build, serve the build                 |
| `check-types`             | `tsc --noEmit` against the packed kit's declarations               |
| `db:generate`             | `drizzle-kit generate` after a change to `src/db/schema.ts`        |
| `db:migrate`              | Applies the migrations (the server also does it on startup)        |
| `seed`                    | 40 waitlist entries, 4 people, 6 early-access requests; rerunnable |
| `make-admin <email>`      | Grants the Better Auth `admin` role to a user who signed up        |
| `smoke`                   | HTTP end-to-end check against a running server                     |
| `reset`                   | Deletes `local.db`                                                 |

## Try this

| Do this                                                                                | And you see                                                                                    |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Sign up at `/sign-up`, then `bun run make-admin you@example.com`, open `/admin`        | The panel. Before `make-admin` it says you are not an admin (403) instead of a blank page      |
| Join the waitlist on the home page, then open `/admin` and approve the entry           | The entry moves from pending to approved; the server logs the "send invite" hook               |
| Signed in, press the early-access button on the home page, then approve it in `/admin` | The Cloud beta area unlocks on reload; revoke it and the area closes again                     |
| `curl localhost:3100/api/beta` with and without a session or approval                  | 401 signed out, 403 without access, 200 once approved: the server-side gate behind the UI hook |

## What this proves, and caveats

Proves, with `bun run smoke` (also run in CI by `.github/workflows/example.yml`):
sign up, sign in with a wrong and a right password, sign out; admin endpoints
answer 401 and 403 until `make-admin`; `/admin` is served; a public waitlist
join is listed and approved by an admin; an early-access request is approved
and revoked and the gated route follows; types compile against the packed
`.d.ts` files; the client bundle contains no database or auth server code.

Honest caveats:

- **The CLI is not used here.** In this branch stack `admin-kit` only prints
  `--help`. `init`, `add` and `doctor` (PR #5, commit 247a044) are on `main`
  but not in this stack, so the kit is wired by hand. The commit "wire the
  waitlist, early access and the admin panel by hand" shows exactly what the
  CLI should produce. Once the stack is rebased on `main`, redo that step with
  the CLI and compare. CI prints a warning that `doctor` was skipped.
- **No visual check was made.** The browser tooling timed out, so nothing here
  was looked at in a browser. The pages are verified over HTTP only (the
  server renders them, the bundle builds); the form interactions and the panel
  rendering are not.
- **No lockfile is committed.** The tarball is rebuilt on every pack, so its
  hash, and with it the `bun.lock` entry, changes every time. A committed
  lockfile would be wrong after the first rebuild. Versions are ranges in
  `package.json`.
- **Hand-written schema.** `src/db/schema.ts` copies the shape the Better Auth
  schema generator writes for the two kit models; `auth generate` was not run.
  If the kit changes its models, the schema and a new migration change by hand.
- **`start` needs Bun.** TanStack Start builds a fetch handler, not a server;
  `scripts/start.ts` adds the listener and static files with `Bun.serve`.
- **Demo only.** There is no mailer (the approve hook only logs), no email
  verification, and the dev secret is public.

## Layout

```
package.json            own dependencies; the kit is file:./vendor/niway-admin-kit.tgz
vendor/                 the packed tarball (gitignored, written by example:install)
drizzle/                committed migrations; 0001 adds the kit's two tables
scripts/                migrate, seed, make-admin, reset, start, smoke
src/db/schema.ts        Better Auth tables plus the kit's waitlistEntry and earlyAccess
src/server/*.server.ts  database, auth and runtime: server only, never in the client bundle
src/lib/                auth client, admin client, typed useEarlyAccess
src/routes/             home, sign-in, sign-up, admin, api/auth/$ and api/beta
```
