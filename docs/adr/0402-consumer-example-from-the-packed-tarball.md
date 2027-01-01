# ADR 0402: The consumer example installs the kit from a packed tarball and stays outside the workspaces

- **Status:** Accepted (recorded retroactively; the decision shipped in PR #10, commits `ba1395e`
  and `9897908`)
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `examples/tanstack-start/package.json` (`file:./vendor/niway-admin-kit.tgz`),
  `scripts/example-install.ts` (`bun run example:install`), `examples/tanstack-start/.gitignore`
  (`vendor/`, `bun.lock`), `.github/workflows/example.yml`, root `package.json` `workspaces`
  (which does not list `examples/*`)

> Numbering note: ADRs created by the retroactive specs for NIW2-300, NIW2-301 and NIW2-306 start
> at 0401 because other agents were creating ADRs on sibling branches in parallel. ADR-0401 was
> later folded into the [admin panel feature doc](../features/admin-panel.md#decisions).

## Context

`@niway/admin-kit` is one published package built by tsdown from six private workspace packages,
published privately to GitHub Packages. Inside the monorepo, the playground consumes the kit through
the workspace: `@admin-kit/*` resolve to `src`, `catalog:` ranges resolve through the root
`package.json`, and the `exports`, `files` and `.d.ts` output are never exercised. The 2026-10-12
audit confirmed that `validate.yml` cannot see a broken `exports` map, a file missing from the
tarball or a `catalog:` range left in the packed `package.json`.

A consumer example has to break on exactly those things. It also has to be runnable by anyone with
a checkout and no registry token, because the package is private and a `read:packages` token is
one more secret for CI and for a developer trying the kit.

## Decision

1. **The example is not a workspace.** `examples/tanstack-start` has its own `package.json`,
   `tsconfig.json`, lockfile policy and real version ranges (`^19.0.0`, `^1.7.7`, ...). The root
   `workspaces` list stays `apps/*` and `packages/*`.
2. **The kit is a tarball dependency.** `"@niway/admin-kit": "file:./vendor/niway-admin-kit.tgz"`.
   The tarball is produced by `bun pm pack` from `packages/admin-kit` after a build, copied into the
   example's gitignored `vendor/`, and installed with `bun install`. One root command,
   `bun run example:install`, does all of it and is the only supported way to install the example.
3. **The example commits no lockfile.** `bun.lock`, `bun.lockb` and `package-lock.json` are
   gitignored. `example-install.ts` deletes the previous lockfile and `node_modules/@niway` before
   reinstalling.
4. **CI consumes the same tarball.** `example.yml` runs `bun run example:install`, then type-checks,
   builds and smoke-tests the example against the production build, on pull requests that touch
   `packages/**`, `examples/**`, `bun.lock` or the workflow. It is not a required check.
5. **Packing is done with bun.** `bun pm pack` resolves `catalog:` ranges to concrete versions in the
   packed `package.json`; `npm pack` would not.

## Alternatives rejected

- **A workspace package under `examples/*`.** Zero install steps, but the kit resolves from source
  and `catalog:` ranges resolve by magic; it tests nothing the playground does not already test.
- **Installing from GitHub Packages.** Closest to what a customer does, but needs a `read:packages`
  token in CI and on every laptop, and only tests a version that has already been released; the
  pre-release artifact is what needs catching.
- **`bun link` or a `link:` dependency.** No pack step, but symlinks bypass `files` and `exports`
  exactly like the workspace does.
- **Committing the lockfile.** Reproducible installs, but the `file:` entry carries the tarball's
  hash, which changes on every pack; `--frozen-lockfile` would fail after every kit change, and a
  committed lockfile would be wrong by construction.
- **Committing the tarball.** Reproducible and offline, but a binary that changes on every kit
  change, bloating history, and a stale copy the moment the kit moves.

## Consequences

- The example catches packing regressions before release: a missing `files` entry, a bad
  `exports` path, a `.d.ts` that does not compile for a consumer, a `catalog:` range that leaked.
- Installs of the example are **not reproducible** between runs: ranges, not a lockfile, decide
  which `@tanstack/*`, `drizzle-orm` or `vite` versions land. A transient upstream break shows up as
  an example failure that has nothing to do with the kit. Accepted for a demo app; the workflow is
  not a required check partly for this reason.
- A fresh clone needs the monorepo installed and the kit built before the example runs; `vendor/`
  is empty until `example:install` has run.
- The example's `vendor/` and `node_modules/` are per-checkout state; a worktree needs its own
  `example:install`.
- Bun is the only supported package manager for the pack step, consistent with the repository
  (`workspaces.catalog` is already bun-only).
- The example's own dependencies (`@tanstack/react-start`, `vite`, `drizzle-kit`, ...) are
  maintained by hand and are not part of the root `bun.lock` or Dependabot's view of the workspace.

## Non-goals

- Testing installation from GitHub Packages with a token; that is a release-time concern (NIW2-305).
- Reproducible builds of the example; it is a smoke test and a demo, not a deliverable.
- Covering frameworks other than TanStack Start, or ORMs other than Drizzle.
- Replacing the playground. The playground develops the kit from source; the example consumes the
  packed kit. Both stay.
- Wiring the example with the CLI. That is NIW2-307's decision to make; it can keep this install
  path unchanged.

## Reopen when

- The example's CI fails for upstream reasons (range drift) often enough that someone wants a
  lockfile back; the fix would be a lockfile plus a script that rewrites the tarball entry, or a
  fixed tarball name with a stable hash.
- The package becomes public, or GitHub Packages access becomes tokenless for the team, so
  installing from the registry costs nothing and matches customers more closely.
- `bun pm pack` stops resolving `catalog:` ranges, or the release pipeline packs with another
  tool, in which case the packed `package.json` must be checked another way.
- A second example (another framework) is added and the shared install script no longer fits one
  `examples/<name>` layout.
