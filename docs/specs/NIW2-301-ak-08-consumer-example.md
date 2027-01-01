# NIW2-301: AK-08 Consumer example app installed from the packed kit

> **Retroactive spec.** It documents work that was already built and is under review in PR
> niway-dev/admin-kit#10 (draft, head `09bc6bb`). It was written after the code, from the code, the
> commit history, the PR description and the audit of 2026-10-12, so it records what was decided
> and shipped; it is not an approval that preceded implementation. Criteria the build did not meet
> are left unchecked below.
> Path: `docs/specs/NIW2-301-ak-08-consumer-example.md` · Linear:
> https://linear.app/niway/issue/NIW2-301 · Written: 2026-10-12 · Epic: NIW2-245 (Admin Kit v0.1) ·
> Stacked on NIW2-300 (branch
> `feature/niw2-300-ak-07-niway-admin-panel-redesign-early-access-admin-screen`).

## One-minute block

### Summary

`examples/tanstack-start` is a small, complete consumer app (TanStack Start, Better Auth, Drizzle on
SQLite through libSQL) that installs `@niway/admin-kit` **from the packed tarball**, the way an
outside developer gets it, never from the workspace sources. It exists to catch what the
playground cannot: a broken `exports` map, a file missing from `files`, a `catalog:` range left in
the packed `package.json`, `.d.ts` files that do not compile for a consumer, or fonts and CSS that
do not survive packing. It has sign up and sign in, a home page with `WaitlistForm`, an
early-access gated area, and `/admin` with `AdminPanel`, on port 3100. A root script
(`bun run example:install`) builds, packs and installs it; a path-filtered, non-required GitHub
workflow packs, installs, type-checks, builds and runs a 28-step HTTP smoke test against the
production build. The kit is **wired by hand**, because the real CLI is on `main` and not in this
branch stack; NIW2-307 (AK-13) redoes the wiring with the CLI.

### Decisions

| Decision                                                                                                               | Why                                                                                                                                                                         | ADR                                                                           |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| The example lives **outside** the bun workspaces, with its own `package.json`, `tsconfig.json` and real version ranges | Inside the workspace the kit resolves from source and `catalog:` ranges resolve by magic; the whole point is to consume the published artifact                              | [ADR-0402](../adr/0402-consumer-example-from-the-packed-tarball.md) (created) |
| The kit is installed from a `bun pm pack` tarball (`file:./vendor/niway-admin-kit.tgz`)                                | The package is private on GitHub Packages; a tarball needs no registry token or `.npmrc`, and `bun pm pack` resolves `catalog:` ranges to real versions                     | ADR-0402                                                                      |
| **No lockfile is committed** for the example                                                                           | The tarball is rebuilt on every pack, so its hash and the lockfile entry change each time; a committed lockfile would be wrong after the first rebuild                      | ADR-0402                                                                      |
| Port **3100**, `strictPort: true`                                                                                      | The playground owns 3000; the auth base URL and the trusted origin are tied to the port, so a silent hop to another port would look like an auth or cookie bug              | none                                                                          |
| `start` serves the production build with `Bun.serve`                                                                   | TanStack Start builds a fetch handler, not a server; `scripts/start.ts` adds the listener and static files, and refuses to start in production without `BETTER_AUTH_SECRET` | none                                                                          |
| CI workflow `example.yml` is **path-filtered and not a required check**                                                | A required check that never reports (because no watched path changed) blocks the merge forever; the workflow header documents how to make it required later                 | none                                                                          |
| The kit is wired by hand, and CI prints a `::warning` that `admin-kit doctor` was skipped                              | The CLI in this stack is the `--help` stub; wiring by hand shows exactly what the CLI should produce, and a visible warning keeps the skipped step from reading as a pass   | none (follow-up: NIW2-307)                                                    |
| Committed Drizzle migrations and a hand-written `src/db/schema.ts`                                                     | Keeps `bun run dev` zero-config; the schema copies the shape Better Auth's generator writes for the two kit models (`auth generate` was not run)                            | none (follow-up noted)                                                        |
| `examples` added to release-please `exclude-paths`; `.env.example` allowed through `.gitignore`                        | Example commits must not bump the kit's version; the example documents its variables in a committed file                                                                    | none                                                                          |

### Open questions

1. When the stack is rebased on `main`, does the CLI-wired example (NIW2-307) replace this
   hand-wired commit, or do both stay as "what the CLI should produce" and "what it does produce"?
2. Should the example's `src/db/schema.ts` be generated with `npx auth generate --output` instead of
   hand-written, now that the docs (NIW2-306) recommend that for Drizzle hosts?
3. Does the example need a browser-level check (Playwright) in CI, or is the HTTP smoke test the
   agreed ceiling for an example app?

### Out of scope

- Using the CLI (`init`, `add`, `doctor`) to wire the example: NIW2-307 (AK-13).
- Documentation changes for the gaps the example exposed (tarball install path, Drizzle guidance,
  `trustedOrigins`, the TanStack Start splat route): NIW2-306 (AK-12).
- A mailer, email verification, or any production hardening in the example; it is a demo with a
  public dev secret.
- Publishing the example, or installing from GitHub Packages with a token.
- Other frameworks (Next.js, Hono) as examples.
- Visual verification in a browser.

## What was built

Commits on the branch, oldest first (merged with the AK-07 branch in `09bc6bb`):

| Commit    | Change                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| `3d60385` | `chore`: keep `examples` out of releases (`release-please-config.json`) and let them commit a `.env.example` |
| `ba1395e` | `feat(example)`: a bare TanStack Start app with Better Auth, Drizzle and SQLite                              |
| `9897908` | `build`: root `example:install` script (`scripts/example-install.ts`)                                        |
| `708f3ac` | `feat(example)`: wire the waitlist, early access and the admin panel by hand                                 |
| `520bd11` | `ci`: `.github/workflows/example.yml` smoke-tests the packed kit through the example                         |
| `95122f1` | `ci`: say out loud that `admin-kit doctor` is skipped until the stack has the real CLI                       |
| `f205af5` | `docs`: the example README, linked from the root README                                                      |

44 files changed, about 2,500 lines added.

### The app (`examples/tanstack-start`)

- Routes: `/` (home with the public `WaitlistForm` and an early-access gated area driven by
  `useEarlyAccess`), `/sign-up`, `/sign-in`, `/admin` (mounts `AdminPanel` with the admin client),
  `api/auth/$` (the Better Auth splat handler, which also serves the kit's endpoints), `api/beta`
  (server-side gate: 401 signed out, 403 without access, 200 once approved), `api/health`.
- Server modules end in `.server.ts` (`db`, `auth`, `runtime`) so they never reach the client
  bundle; the PR checked that the client bundle contains no libsql or drizzle.
- `src/db/schema.ts`: Better Auth's `user`, `session`, `account`, `verification` plus the kit's
  `waitlistEntry` and `earlyAccess`, keyed exactly as the Drizzle adapter expects. Migrations
  `0000` (auth tables) and `0001` (kit tables) are committed with their Drizzle snapshots; the
  server applies them on startup.
- Scripts: `dev`, `build`, `start` (Bun), `check-types` (against the packed `.d.ts`),
  `db:generate`, `db:migrate`, `seed` (40 waitlist entries, 4 people, 6 early-access requests;
  rerunnable), `make-admin <email>` (grants the Better Auth `admin` role out of band), `smoke`,
  `reset`.
- Environment: `BETTER_AUTH_URL` (default `http://localhost:3100`, also the only trusted origin),
  `BETTER_AUTH_SECRET` (a throwaway dev default; required and refused-if-unset when
  `NODE_ENV=production`), `DATABASE_URL` (`file:./local.db`). Documented in `.env.example`.
- `vite.config.ts` loads `.env` into `process.env` for the server modules, sets port 3100 with
  `strictPort`, and orders `tanstackStart()` before `react()`.

### Install path (`scripts/example-install.ts`, `bun run example:install`)

1. Builds `packages/admin-kit` (the build bundles the private workspace packages in).
2. `bun pm pack --destination <tmp>` (resolves `catalog:` ranges in the peer dependencies).
3. Copies the tarball to `examples/tanstack-start/vendor/niway-admin-kit.tgz` (gitignored).
4. Removes the example's old `node_modules/@niway` and `bun.lock`, then `bun install` in the
   example.

### CI (`.github/workflows/example.yml`)

Triggers on pull requests that touch `packages/**`, `examples/**`, `bun.lock` or the workflow, and
on `workflow_dispatch`; skips release-please branches; `contents: read` only; cancels superseded
runs. Steps: `bun install --frozen-lockfile` (bun 1.3.14), `bun run example:install` (no heap flag; the build peaks under 1 GB), run the packed CLI (`bunx admin-kit --help`) and emit
`::warning title=admin-kit doctor skipped::...`, `check-types`, `build`, then start the production
server with a CI-only secret, wait for `/api/health`, and run `bun run smoke` (server log printed on
failure).

### Housekeeping

`examples/tanstack-start/src/routeTree.gen.ts` added to the oxlint and oxfmt ignores; root
`README.md` links the example; the example README documents run steps, environment, scripts, a
"Try this" table, what the smoke test proves, honest caveats and the layout.

## Decisions taken during the build, and why

1. **Out of the workspaces, from a tarball** (ADR-0402). This is the only arrangement in which the
   artifact under test is the one a customer receives. The playground, inside the workspace, is for
   developing the kit; the example is for consuming it.
2. **No committed lockfile.** Every `bun pm pack` yields a different tarball hash, so a committed
   `bun.lock` would mismatch after the first rebuild and `--frozen-lockfile` would fail. Versions
   are ranges in `package.json` instead; the trade-off (non-reproducible installs for the example)
   is accepted for a demo app and recorded in ADR-0402.
3. **Port 3100, strict.** Cookies and `trustedOrigins` are bound to `http://localhost:3100`. Vite's
   default behavior of walking to the next free port would silently break sign-in with a `403
Invalid origin`, the kind of failure that gets misread as a kit bug.
4. **`Bun.serve` for `start`.** TanStack Start's build output is a fetch handler. The script also
   serves fingerprinted client assets with a one-year immutable cache header and fails at startup,
   not on the first request, when the production secret is missing.
5. **Path-filtered, not required.** The workflow header explains both the reason and the two ways
   to make it required later (drop the `paths:` filter, or add an always-running fan-in job). The
   audit of 2026-10-12 repeats "don't make path-filtered checks required" among the manual GitHub
   settings for NIW2-305.
6. **Wired by hand, loudly.** The packed `dist/cli.js` in this stack only prints `--help`. Rather
   than skip the CLI step silently, CI runs the bin (proving the tarball ships an executable) and
   prints a visible warning. The hand-wiring commit `708f3ac` is the reference for what the CLI
   must produce.
7. **Hand-written schema and committed migrations.** The schema copies the generator's shape for
   the two kit models; `auth generate` was not run. If the kit changes its models, the example's
   schema and a new migration change by hand until the CLI wires it (NIW2-307) or the schema is
   generated (open question 2).
8. **`examples` excluded from release-please.** A commit that only touches the example must not
   bump `@niway/admin-kit`'s version or appear in its changelog.

## Known gaps and follow-ups

- **The CLI is not used.** `init`, `add waitlist`, `add early-access`, `doctor` were "Unknown
  command" in this stack. NIW2-307 (AK-13) wires the example with the real CLI once the stack picks
  up `main`; compare the result against `708f3ac`.
- **Not verified in a browser.** The pages are verified over HTTP only (the server renders them,
  the bundle builds); form interactions and the panel's rendering were not seen.
- **Docs gaps found while building it** (fixed in NIW2-306, AK-12): no tarball install path; stale
  "the panel has no early-access section"; no Drizzle-host guidance (schema keys,
  `drizzle-kit generate` versus `auth generate`); nothing on `trustedOrigins`; nothing on the
  TanStack Start `/api/auth/$` splat route.
- **Packed `package.json` lists unpublished `@admin-kit/*` devDependencies.** Harmless for
  consumers (devDependencies are not installed), untidy. Not fixed.
- **`bun pm pack` resolves `catalog:` ranges; `npm pack` would not.** The release workflow must
  keep packing with bun, or the published peer ranges will be literal `catalog:` strings. A test
  for this is a candidate for NIW2-305 (AK-11).
- **`start` needs Bun.** A consumer on Node would need a different adapter; the example does not
  show one.
- **Hand-written schema may drift** from the kit's models, and from NIW2-304 (AK-10), which adds
  indexes and safer FK defaults.
- **No lockfile** means the example's dependency tree is not reproducible between runs (ADR-0402
  accepts this).
- **The example's `vendor/` tarball is gitignored**, so a fresh clone cannot run the example
  without the monorepo install and build first; the README says so.

## Acceptance criteria

State as of 2026-10-12. "Per PR #10" means reported by the PR description and the audit; this spec
did not re-run the example (only `bun run check:ci` was run while writing it).

- [x] `examples/tanstack-start` exists outside the bun workspaces with its own `package.json`,
      pinned ranges and no `catalog:` references.
- [x] The kit is installed from `file:./vendor/niway-admin-kit.tgz`, written by
      `bun run example:install`, never from the workspace sources.
- [x] The example type-checks against the packed `.d.ts` files (`check-types`; per PR #10, also in
      CI).
- [x] `bun run smoke` passes 28 checks in dev and against `build` + `start`: sign up, sign in with
      a wrong and a right password, sign out; admin endpoints 401 anonymous and 403 non-admin;
      `make-admin`; `/admin` 200; waitlist join, list and approve; early access request → 403,
      approve → 200, revoke → 403 (per PR #10 and the audit).
- [x] The client bundle contains no libsql or drizzle (per PR #10).
- [x] `start` refuses to run in production without `BETTER_AUTH_SECRET` (`scripts/start.ts`).
- [x] `.github/workflows/example.yml` packs, installs, type-checks, builds and smoke-tests the
      production build; it is path-filtered and not a required check, and says so in its header.
- [x] CI emits a visible warning that `admin-kit doctor` was skipped, instead of passing silently.
- [x] `examples` is excluded from release-please; `.env.example` is committed; `routeTree.gen.ts`
      is ignored by lint and format.
- [x] The root `bun run verify` passes with the example present (per PR #10).
- [x] The example README documents run steps, environment, scripts, what the smoke test proves and
      the caveats; the root README links it.
- [ ] The example is wired with the real CLI (`init`, `add`, `doctor`) and `doctor` runs in CI.
      **Not done** (NIW2-307).
- [ ] Manual browser pass of sign-up, the waitlist form, the early-access button and `/admin`.
      **Not done.**
- [ ] The example's docs gaps are closed. **Done on another branch** (NIW2-306); not on this one.

## Testing: failures this change must survive

Items marked "owned" are covered by the smoke test, the workflow or a script on the branch.

1. A subpath is missing from the packed `exports` map, or points at a file not in `files`. Owned:
   `check-types` and `build` against the tarball fail.
2. A `catalog:` range survives into the packed `package.json`. Owned: `bun install` of the tarball
   in the example fails to resolve it.
3. `admin.css` or a font file does not ship, or the stylesheet references a path that does not
   exist after install. Partly owned: the build fails on a missing stylesheet import; a missing
   font file is not detected over HTTP (the admin panel feature doc's `exports.test.ts` guard owns it
   in the workspace).
4. The `bin` does not ship or is not executable. Owned: `bunx admin-kit --help` in CI.
5. The server starts in production without a secret. Owned: `scripts/start.ts` exits 1; the smoke
   step would never reach `/api/health`.
6. Sign-in fails with `403 Invalid origin` because the port or origin drifted. Owned: `strictPort`
   plus the smoke test's sign-in step.
7. A non-admin reaches `/admin` data or the admin endpoints. Owned: smoke checks 401 and 403 before
   `make-admin`.
8. The early-access gate does not follow approve and revoke. Owned: smoke walks request → 403,
   approve → 200, revoke → 403.
9. Server-only modules (`db`, `auth`) leak into the client bundle. Owned by the PR's manual check;
   not a scripted test on the branch.
10. A stale lockfile pins an old tarball hash and `bun install` fails or installs the wrong kit.
    Owned: `example-install.ts` deletes `bun.lock` and `node_modules/@niway` before installing.
11. The smoke test passes against the dev server but not against the production build. Owned: CI
    runs it against `build` + `start`.
12. An example-only commit bumps the kit's version. Owned: release-please `exclude-paths`.
13. The CLI step is skipped and nobody notices. Owned: the `::warning` annotation; NIW2-307 replaces
    it with a real `doctor` run.
14. Form interactions or the panel render incorrectly in a browser. Not owned; manual pass.

## Sources and unverified claims

- PR #10's description and the audit file `admin-kit-wt/_audit/findings.md` (section "Consumer
  example app findings", 2026-10-12) are the sources for the 28-check smoke result, the bundle
  content check and the `bun pm pack` versus `npm pack` observation. None were re-run for this
  spec.
- "TanStack Start builds only a fetch handler" is taken from the PR and the `start.ts` comment; the
  TanStack Start documentation was not re-read.
- ADR numbering starts at 0401 for the ADRs created by this stack of retroactive specs because
  other agents are creating ADRs on sibling branches in parallel. ADR-0401 (fonts and icons) was
  later folded into the [admin panel feature doc](../features/admin-panel.md#decisions).

## Change log

| Date       | Change                                                         | Approved by |
| ---------- | -------------------------------------------------------------- | ----------- |
| 2026-10-12 | Retroactive spec written from PR #10, the branch and the audit | pending     |
