---
title: CLI
description: Install the waitlist or early access into an existing app with init, add and doctor.
---

The `admin-kit` command installs the three layers (backend plugins, migrations and the admin panel) into an app that already uses Better Auth, and checks them afterwards. Run it from the root of your app.

```bash
bun add niway-admin-kit
bunx niway-admin-kit init
bunx niway-admin-kit add waitlist
bunx niway-admin-kit doctor
```

Run it as `niway-admin-kit`, the package name. The installed command is also called `admin-kit`, but `bunx admin-kit` in a project without the kit asks npm for a different package of that name.

## What it supports

| Detected    | Values                                     |
| ----------- | ------------------------------------------ |
| Framework   | TanStack Start, Next.js (App Router), Hono |
| ORM         | Drizzle, Prisma, Kysely                    |
| Auth config | The file that calls `betterAuth(...)`      |

Hono has no React route, so `add` prints the panel snippet for you to place. Convex and Firebase hosts are not supported.

## `init`

Detects the framework, the ORM and the files that call `betterAuth(...)` and `createAuthClient(...)`, then writes them to `admin-kit.json`. It changes nothing else.

## `add <addon>`

`add waitlist` or `add early-access` (the [features](/features/) add-on is installed by hand):

1. adds the server plugin and its import to the `plugins` of `betterAuth({...})`;
2. adds the client plugin to `createAuthClient({...})`;
3. runs the Better Auth CLI (`auth generate`) to produce the schema, and shows it as a diff;
4. creates the admin route (`/admin`) and a shared `admin-client` file;
5. for the waitlist, creates an example page with `<WaitlistForm />`.

Existing files other than the Better Auth config are never overwritten. Running `add` twice changes nothing the second time.

The schema step writes `auth-schema.ts` next to your Drizzle schema, or merges into `prisma/schema.prisma`. If your own Drizzle schema already declares the Better Auth tables, it prints only the add-on's table for you to paste. Creating and applying the SQL migration stays your step: `drizzle-kit generate && drizzle-kit migrate`, or `prisma migrate dev`. With Kysely, the Better Auth CLI applies the tables to the database itself, after you confirm.

### When the code has an unknown shape

Edits go through a parser. If the Better Auth call takes its options from a variable, or `plugins` is not an inline array, the CLI does not guess: it prints the exact import and plugin line to add by hand.

When `add` wrote `auth-schema.ts`, two steps stay yours: include it in the `schema` of `drizzle.config.ts`, and pass its tables in the schema object Better Auth reads, in `drizzle(client, { schema })` or in `drizzleAdapter(db, { schema })` when that call has its own.

## Diffs and `--yes`

Every file change prints a diff and asks before writing. `--yes` (`-y`) applies the changes without asking, for agents and CI; the diffs are still printed. Without a terminal and without `--yes`, the answer is no and nothing is written.

## `doctor`

Checks, and exits with code 1 when any check fails:

- `admin-kit.json` exists; `niway-admin-kit` is declared; the installed `better-auth` satisfies the range the kit supports;
- each installed add-on's server and client plugin are in the Better Auth config;
- the add-on's table and columns are in your schema, and a SQL migration creates the table;
- the host can tell who is an admin (the Better Auth `admin()` plugin, or an `isAdmin` option);
- with `--url http://localhost:3000`, the add-on's admin endpoint answers 401 or 403 without a session.

`doctor` reads your schema and migration files and never opens the database. If you renamed a table through the add-on's `schema` option, set `tableNames` in `admin-kit.json`, for example `{ "tableNames": { "waitlistEntry": "early_list" } }`.
