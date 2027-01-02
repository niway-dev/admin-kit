---
title: CLI
description: The admin-kit command - setup edits to a host app, operator commands over the admin API, and the throwaway `up` server.
lastVerified: 2027-01-01
paths:
  - packages/cli/src
  - packages/core/src/adapters/token.ts
  - packages/admin-kit/src/cli.ts
  - packages/admin-kit/tsdown.up.config.ts
  - packages/admin-kit/up
---

## What it does

`init`, `add` and `doctor` install an add-on into a Better Auth or Convex app and check it. `waitlist`,
`early-access` and `features` let an operator or an agent run admin operations from a terminal.
`up` starts a throwaway admin panel and API on a SQLite file.

## How it works

1. `run()` (`packages/cli/src/index.ts`) finds the command word and hands it to the setup, operator
   (`ops/`) or `up` (`up/`) code.
2. Setup commands detect the app, edit it through an AST splice and write only through `review()`,
   which prints a diff and asks.
   In a Convex app `add` edits only `convex.config.ts` and prints the wiring (PR #114).
3. Operator commands wrap the kit's HTTP client, add `Authorization: Bearer`, and print JSON or text.
4. The server accepts the token through `tokenIdentity`, composed with the host's identity.
5. `up` checks its flags in `dist/cli.js`, then imports `dist/up/server.js`, which mounts the
   add-on definitions on the Hono adapter and serves the prebuilt panel from `dist/up/panel/`.

## Decisions

- **Operator commands go through the admin HTTP API, never the database**, so hooks, access
  policies, status transitions and audit apply. _Rejected:_ direct database access, which skips
  them. _Reopen when:_ an operation must work while no app can run and `up` cannot cover it.
- **The machine credential is a named bearer `tokenIdentity`, optionally read-only**, and its user
  is a `machine`: admin routes only, never the signed-in person. _Rejected:_
  `@better-auth/api-key`: Better Auth 1.7.7 does not ship it, and its keys do not satisfy the
  kit's authoritative admin check, which reads the session cookie. _Reopen when:_ tokens must be
  issued or revoked without a redeploy, or Better Auth's API keys pass that check.
- **`up` runs on Bun only, on `bun:sqlite`**, so the package gains no native dependency.
  _Rejected:_ libsql's native binaries, for every install. _Reopen when:_ users without Bun need
  `up`.
- **The `up` panel is a prebuilt browser bundle that includes React**, so `up` works from `bunx`
  with nothing else installed. `dist/up/` is 731 KB (2026-12-29); `exports.test.ts` caps it under
  1 MB. _Rejected:_ reusing the private playground, which is not published. _Reopen when:_ the cap
  is hit.
- **Operator output: exit 0, 1 (API, network, runtime) or 2 (usage), and `--json` alone on
  stdout** with errors on stderr, so a script can branch without reading text. A failed hook exits
  0 because the decision was applied. _Rejected:_ exit 1 for a failed hook, which invites a retry
  of an applied change. _Reopen when:_ a script cannot tell an outcome from code plus JSON.
- **The host-editing safety contract covers `init`, `add` and `doctor`:** their writes stay inside
  the project, show a diff and ask (`--yes` approves, no terminal means no), and never replace a
  scaffold the host changed. Operator commands and `up` edit no host files (`up` writes only its
  database) and read `ADMIN_KIT_*` variables by design. _Rejected:_ trusting `admin-kit.json`,
  which teammates and pull requests edit; an `--overwrite` flag. _Reopen when:_ a write is needed
  outside `review()`, or a second process has to be spawned. `doctor` also reads `ADMIN_KIT_TOKEN`,
  only to warn about a value the server would refuse, and never prints it. The full rules stay in
  `docs/specs/NIW2-307-ak-13-cli-wiring-and-security.md`, including the generated-code allowlist,
  no ambient reads, own-key lookups (`Object.hasOwn`) and two-phase validation.
- **Schema generation runs the Better Auth CLI, pinned to the installed `better-auth` version**,
  without a shell, after a prompt or `--yes`, so the host's adapter and renames apply.
  _Rejected:_ generating in-process with `auth/api`, which ties the kit to an internal API.
  _Reopen when:_ `generate` accepts a factory config, tables are needed without a Better Auth
  config, or `auth` stops releasing in step with `better-auth`.
- **No MCP server yet:** agents use the CLI. _Rejected:_ a second surface over the same API.
  _Reopen when:_ an agent workflow needs tools that a shell cannot provide.

## Gotchas

These parts of the safety contract were decided (`docs/specs/NIW2-307-ak-13-cli-wiring-and-security.md`)
and are not built:

- Under `--yes`, `add` still runs `auth@latest` when `better-auth` is not installed
  (`authCliPackage` in `add.ts`).
- Only writes and config-named files are confined to the project: the source walk follows
  symlinks, and `schema` entries from `drizzle.config.ts` are read unchecked.
- Paths are screened by a denylist (`paths.ts`), not an allowlist. There is no `--dry-run` and no explicit two-phase
  validation.
- A factory-shaped auth file is not detected: the generator fails and `add` exits 1 after its file
  edits.

Operating:

- `up` compares the `Host` header on loopback, so a proxy such as `tailscale serve` needs
  `--allow-remote`; an SSH tunnel does not.
- The CLI sends no Cloudflare Access headers, so Access in front of the admin routes blocks it.
