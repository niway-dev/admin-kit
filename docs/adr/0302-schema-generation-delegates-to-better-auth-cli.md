# ADR 0302: Schema generation delegates to the pinned Better Auth CLI, with consent

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** partial. Pinning to the installed `better-auth` version, the
  confirmation prompt, the shell-less `spawn` and the temporary output directory are on branch
  `feature/niw2-307-ak-13-wire-the-consumer-example-with-the-real-cli-cli`
  (`packages/cli/src/add.ts:27-30,94-186`, `io.ts:24-33`). Factory detection before spawning,
  the `--yes`-never-`latest` rule and the prompt wording are pending (spec
  `docs/specs/NIW2-307-ak-13-cli-wiring-and-security.md`, section 3).
- **Numbering:** starts at 0301 because sibling tickets create ADRs in parallel.

## Context

`admin-kit add <addon>` must give the host the add-on's tables in its own ORM's shape
(Drizzle schema, Prisma model, or applied Kysely migration). Better Auth already ships a
generator (`npx auth@<version> generate`) that loads the host's `betterAuth(...)` config and
emits the schema for every plugin in it, honouring the host's adapter, dialect and `schema`
renames. Loading that config means executing the host's TypeScript with `.env` and
`.env.local` loaded (Better Auth `packages/cli/src/utils/get-config.ts`, c12 + jiti, fetched
2026-10-12), and it requires the file to export `auth`, `default.auth` or `default`; a
factory function is not accepted.

Before this branch the CLI ran `auth@latest` under `--yes` without asking: a newest-release
download and a code execution the user never saw. The consumer example also showed the
factory case: its `createAuth(db, options)` makes the generator fail, and `add` exited 1 after
its file edits had already been applied.

The alternative exists in the repository's own tests: `packages/cli/src/test-app.ts` calls
`generateDrizzleSchema` from `auth/api` in-process to produce the schema for the plugins it
knows, without executing any host file.

## Decision

1. `add` generates the schema by spawning the Better Auth CLI, **pinned to the installed
   `better-auth` version** (`auth@<x.y.z>` from `node_modules/better-auth/package.json`,
   validated against `^\d+\.\d+\.\d+$`). The two are released together.
2. The spawn uses `child_process.spawn(command, args)` with no shell; `command` comes from a
   fixed table keyed on the lockfile present (`bunx`, `pnpm dlx`, `yarn dlx`, `npx --yes`);
   `args` is an array whose only host-controlled element, the config path, passed ADR-0301's
   allowlist and cannot start with `-`. Output goes to a `mkdtempSync` directory and is shown
   as a diff before any host file changes.
3. The run happens only after a prompt that names the download and the execution ("downloads
   `auth@1.7.7` and runs your auth config with your environment"), or under `--yes` **when the
   version is pinned**. When it cannot be pinned, the CLI prints the command as a manual step
   and never runs `auth@latest` on the user's behalf.
4. Before spawning, the CLI checks that the auth file binds `betterAuth(...)` to an exported
   `auth` or a default export. A factory or any other shape is a known limitation of the
   generator: the CLI prints the exact manual step (run the generator on a temporary
   `export const auth = betterAuth({...})` file with the same plugins, copy the model block)
   and exits 0. A spawn that runs and fails still exits 1 with the generator's output.
5. In-process generation through `auth/api` is **not** adopted in v0.x.

## Alternatives rejected

- **In-process generation with `auth/api`** (what the tests do): gives up the host's adapter,
  dialect and `schema` renames unless re-implemented, adds the `auth` CLI package to the
  published kit's dependencies, and version-couples the kit to a `better-auth` internal API.
  It would remove the spawn, the download and the factory problem; this is the strongest
  alternative and the reopen condition below.
- **`auth@latest`** (the state before this branch): gives up reproducibility and lets a new
  release run unreviewed under `--yes`.
- **Spawn through a shell** (`exec` with a command string): gives up the argument boundary
  the array provides.
- **Always run, no prompt** (shadcn-style dependency install under one `--yes`): gives up the
  user's chance to see that an external package will execute their config with their secrets.
- **Ship the kit's own schema templates per ORM** (static files): gives up the host's
  dialect and renames and duplicates what the generator owns; it would drift on every Better
  Auth change.

## Consequences

- A fresh project with `better-auth` installed gets its schema in one consented step; one
  without it gets a printed command.
- Factory-shaped hosts (the consumer example) get a manual step and exit 0 instead of a
  failing spawn; the example README's hand-step table is the reference for that step.
- The kit depends on the Better Auth CLI's output shape (`export const <model> = …` blocks are
  extracted by regex in `add.ts:169`); a change there breaks the Drizzle hand-over path and is
  caught by the scripted test, which runs the real generator.
- The published kit stays free of the `auth` package; `auth` remains a devDependency of
  `@admin-kit/cli` for tests.

## Non-goals

- Sandboxing or auditing what the Better Auth CLI does once it runs.
- Supporting factory configs in the generator (that is Better Auth's decision).
- Applying migrations for Drizzle or Prisma hosts; `drizzle-kit` and `prisma migrate` stay
  the host's own step, reported by `doctor`.

## Reopen when

- Better Auth's `generate` accepts a factory or an options object, making rule 4 obsolete.
- A second host (NIW2-308's raw Drizzle/Prisma question) needs tables without a Better Auth
  config at all; in-process generation then becomes the only route and this ADR is superseded.
- The `auth` CLI package stops being released in lockstep with `better-auth` (pinning by the
  peer's version would then pick a non-existent or wrong package).
- A security advisory on the `auth` CLI package makes "pinned to the installed peer" the
  wrong default (then pin to a known-good floor instead).
