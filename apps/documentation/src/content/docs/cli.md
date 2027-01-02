---
title: CLI
description: Install an add-on with init, add and doctor, operate a running app from the terminal, and start a throwaway admin server with up.
---

The `admin-kit` command does three things:

- **Set up:** `init`, `add` and `doctor` install the three layers (backend plugins, migrations and the admin panel) into an app that already uses Better Auth or [Convex](#convex), and check them afterwards.
- **[Operate](#operate-from-the-terminal):** `waitlist`, `early-access` and `features` commands call the admin API of a running app.
- **[Serve a throwaway panel](#admin-kit-up):** `up` starts an admin server on a SQLite file.

Run the setup commands from the root of your app.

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

Hono has no React route, so `add` prints the panel snippet for you to place. [Convex apps](#convex) have their own flow. The CLI does not set up an app on Firebase: run the kit next to it as [a separate service](/where-data-lives/).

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

If `ADMIN_KIT_TOKEN` is set in its environment and is shorter than 32 characters, or has spaces around it, `doctor` also warns: a server configured with that value refuses to start.

`doctor` reads your schema and migration files and never opens the database. If you renamed a table through the add-on's `schema` option, set `tableNames` in `admin-kit.json`, for example `{ "tableNames": { "waitlistEntry": "early_list" } }`.

## Convex

An app is a Convex app when `convex` is in `package.json` or it has a `convex.config.ts`. The functions directory is `convex`, or `functions` in `convex.json`. One exception: when `betterAuth(...)` is called outside that directory and the app uses Drizzle, Prisma or Kysely, the CLI treats it as a Better Auth app.

- **`init`** records the Convex project in `admin-kit.json`. It does not ask you to set up Better Auth, and suggests `bun add niway-admin-kit niway-admin-kit-convex` for whichever is missing (with your package manager).
- **`add <features | waitlist | early-access>`** adds `app.use(adminKit)` to `convex/convex.config.ts`, creating the file if needed, after showing the diff. It then **prints**, without writing them, `convex/identity.ts`, `convex/http.ts` with every installed add-on, an `<AdminPanel />` for `/api/admin-kit/*`, and the environment and operator commands. There is no schema to generate or migrate. [People](/convex/#people) is wired by hand.
- **`doctor`** checks that both packages are declared, that `convex.config.ts` registers `adminKit`, and that each installed add-on is mounted in `convex/http.ts` (a warning, since the definitions may live in another module). `--url https://<deployment>.convex.site` probes the admin endpoints.

The printed panel does not send the signed-in user's Convex token: add it as the [Convex guide](/convex/#5-serve-the-panel) shows.

## Operate from the terminal

These commands list and decide waitlist entries and early access requests, and set feature flags. They call your app's admin API and never open its database, so access rules, status checks, hooks (such as an `onApprove` email) and the audit log apply as they do in the panel. They write no files.

### Connect

The app has to accept a bearer token: add [`tokenIdentity`](/providers/#machine-access-with-a-token) to it. (`up`, below, already does.)

| Variable              | Flag          | Value                                                                              |
| --------------------- | ------------- | ---------------------------------------------------------------------------------- |
| `ADMIN_KIT_URL`       | `--url`       | The app, for example `https://app.example.com`. Required                           |
| `ADMIN_KIT_BASE_PATH` | `--base-path` | Where the kit is mounted. Default `/api/auth`                                      |
| `ADMIN_KIT_TOKEN`     | `--token`     | The bearer token. Prefer the variable: an argument shows in `ps` and shell history |

A flag wins over its variable. The base path depends on the server: a Better Auth plugin answers under `/api/auth`, the default. The Hono adapter, Convex and `up` answer under `/api/admin-kit`, so set it there. The URL takes no user, password, query string or fragment.

```bash
export ADMIN_KIT_URL=https://app.example.com
read -rs ADMIN_KIT_TOKEN && export ADMIN_KIT_TOKEN
bunx niway-admin-kit waitlist list --status pending
```

The token is replaced with `[redacted]` in everything the commands print. Sent over plain `http` to another machine (not `localhost`, `127.x` or `::1`), the CLI warns on stderr (not with `--json`) and sends it anyway, because a private network such as Tailscale encrypts below HTTP. Use `https` unless you know the path is encrypted.

### Commands

| Example, after `bunx niway-admin-kit`               | What it does                                      |
| --------------------------------------------------- | ------------------------------------------------- |
| `waitlist list --status pending --limit 20`         | Entries. Also `--search <q>` and `--offset <n>`   |
| `waitlist stats`                                    | Counts by status                                  |
| `waitlist approve <id> <id>`                        | Approve one or more entries                       |
| `waitlist reject <id>`                              | Reject one or more entries                        |
| `early-access list --feature new-editor`            | Requests. Also `--status`, `--limit`, `--offset`  |
| `early-access stats`                                | Counts by status                                  |
| `early-access approve <id>`                         | Approve one or more requests                      |
| `early-access reject <id>`                          | Reject one or more requests                       |
| `early-access revoke <id>`                          | Take access back from one or more                 |
| `features list`                                     | Every flag with its mode, opt-in and counts       |
| `features stats`                                    | Counts of flags, grants and opt-ins               |
| `features set new-editor --mode targeted --opt-in`  | Set a flag. `--mode` is `on`, `off` or `targeted` |
| `features grants new-editor --limit 20`             | Who has a grant                                   |
| `features grant new-editor --email ada@example.com` | Grant to a person, by `--email` or `--user <id>`  |
| `features revoke new-editor <userId>`               | Remove a person's grant                           |

`features set` keeps the flag's current opt-in setting unless you pass `--opt-in` or `--no-opt-in`. The server decides whether a flag may allow opt-in at all.

With several ids, `approve`, `reject` and `revoke` drop duplicates and send batches of the server's `maxBatchSize` (100 by default). If a later batch fails, the output shows what was already applied, the error goes to stderr and the exit code is 1.

### JSON output

`--json` prints one JSON document on stdout. An error is a JSON document on stderr:

```json
{ "error": { "code": "ENTRY_NOT_PENDING", "message": "Entry is already approved", "status": 409 } }
```

| Command                       | Shape on stdout                                |
| ----------------------------- | ---------------------------------------------- |
| `list`                        | `{ entries, total, limit, offset }`            |
| `stats`                       | An object of counts                            |
| A decision on **one** id      | `{ entry, hookError? }`                        |
| A decision on **several** ids | `{ updated, skipped, notFound, hookFailures }` |
| `features list`               | `{ features }`                                 |
| `features set`                | `{ state }`                                    |
| `features grants`             | `{ grants, total, limit, offset }`             |
| `features grant`              | `{ grant, changed }`                           |
| `features revoke`             | `{ revoked }`                                  |

### Exit codes

| Code | Meaning                                                                |
| ---- | ---------------------------------------------------------------------- |
| `0`  | The command ran                                                        |
| `1`  | The API refused, or the network or runtime failed                      |
| `2`  | Usage error: a missing setting, a bad flag, a bad URL. Nothing is sent |

Exit 0 does not mean every part succeeded:

- A decision whose **hook failed** was applied, so it exits 0. The output carries `hookError` (one id) or `hookFailures` (several). Retry the hook from the admin panel.
- A decision on **several** ids exits 0 when some are `skipped` (no longer in a state that allows it) or `notFound`. On a single id the same cases exit 1, with status 409 or 404.

Each request gives up after 15 seconds (`TIMEOUT`). After a write that timed out, the change may have been applied: list before retrying. Redirects are not followed (`REDIRECT`), and an answer that is not the kit's JSON is `INVALID_RESPONSE`; both usually mean a wrong `--url` or `--base-path`, or a login page in front of the API.

### Read-only tokens

A token declared with `readOnly: true` can run `list`, `stats` and `grants`. A command that changes something answers 401 `UNAUTHORIZED`. Give one to anything that only needs to look.

## `admin-kit up`

Starts a throwaway admin server on your machine: the admin panel and its API on a SQLite file, with no app and no deploy. Start it, change data, stop it with `Ctrl+C`.

```bash
bunx --bun niway-admin-kit up
bunx --bun niway-admin-kit up --db ./data.sqlite --feature new-editor --feature ai-assist
```

It needs [Bun](https://bun.sh): under Node it exits with that command as a hint. It creates the database file and any missing table. It never changes an existing table.

It prints a link that signs you in, and the three `export` lines for the operator commands in another terminal. There are no user accounts: the link carries a token, which becomes a cookie for that port.

| Flag               | Default              | What it does                                                                                       |
| ------------------ | -------------------- | -------------------------------------------------------------------------------------------------- |
| `--db <path>`      | `./admin-kit.sqlite` | SQLite file, or `:memory:`                                                                         |
| `--port <n>`       | `4000`               | Port to listen on                                                                                  |
| `--host <addr>`    | `127.0.0.1`          | Address to listen on. Anything but loopback also needs `--allow-remote`                            |
| `--allow-remote`   | off                  | Accept other host names, and that the token travels over plain HTTP                                |
| `--feature <key>`  | none                 | Repeatable. Mounts early access and feature flags; without it only the waitlist is served          |
| `--token <token>`  | new each run         | Or `ADMIN_KIT_TOKEN`. At least 32 characters, no spaces, quotes, commas, semicolons or backslashes |
| `--secret <value>` | new each run         | Or `ADMIN_KIT_SECRET`. At least 32 characters. Signs waitlist status links                         |

A feature key is lowercase letters, digits and dashes, and starts with a letter. Each one is a Labs flag, off by default.

If `ADMIN_KIT_TOKEN` is already exported, `up` uses that token instead of a new one, says so, and prints it with the rest.

### Reaching it from another machine

By default it listens on `127.0.0.1` and answers only requests whose `Host` is a loopback name, which also stops a web page from reaching it through DNS rebinding.

- **SSH tunnel (simplest).** Keep the defaults on the server, run `ssh -L 4000:127.0.0.1:4000 you@server` on your machine, and open the printed link there.
- **`tailscale serve` or another proxy.** It sends its own host name, so start `up` with `--allow-remote`.
- **Direct, on a private network.** `--host <tailscale-ip> --allow-remote`. Do not expose it to the internet: the token travels over plain HTTP, and the public endpoints (such as joining the waitlist) need none.

### What it is not

- It is not your app. It mounts the add-ons with their default table names and fields and none of your hooks, access policies or email provider, so approving an entry there sends nothing.
- It has no user directory. Granting a feature to a person answers `USER_LOOKUP_UNAVAILABLE`, and early access requests show a user id without an email.
- The secret is new on every run, so waitlist status links stop working after a restart, unless you pass `--secret` (or `ADMIN_KIT_SECRET`) with the same value each time.

The package ships the licenses of the code bundled into `up` in `dist/up/THIRD_PARTY_LICENSES.txt`.
