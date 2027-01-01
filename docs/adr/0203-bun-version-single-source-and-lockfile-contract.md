# ADR 0203: one Bun version in `packageManager`; the frozen install under that version is the lockfile contract

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** done: no workflow passes `bun-version`; `setup-bun` reads `packageManager` (`bun@1.5.0`), and `scripts/workflows.test.ts` asserts both. The pin was bumped from `bun@1.3.14` to `bun@1.5.0`, with `bun.lock` reinstalled under the new version, because type checking, linting and formatting now run on Bun's native `bun check`, `bun lint` and `bun fmt`.

## Context

Bun is required by the workspace (the root `workspaces.catalog` is not understood by npm or pnpm). The version appears in five places: `packageManager` in the root `package.json` and a literal `bun-version: 1.3.14` in `validate.yml`, `example.yml`, `release.yml` and `lowest-peers.yml`. The dev-tooling upgrade on this branch regenerated `bun.lock` with Bun 1.4.2 on the developer's machine. Nothing checked whether the pinned CI version could read that lockfile.

Measured for this decision: Bun 1.3.14, run as `bun install --frozen-lockfile --lockfile-only --ignore-scripts` on a copy of every workspace `package.json` plus the 1.4.2 lockfile, resolved 875 packages and left `bun.lock` byte-identical. So the drift was not a defect this time, but it was luck, not a rule. `oven-sh/setup-bun` resolves the version from `packageManager`, then `engines.bun`, then `latest` when none is given.

## Decision

- `packageManager` in the root `package.json` is the only place the Bun version is written. It is `bun@1.5.0`: type checking, linting and formatting run on the native `bun check`, `bun lint` and `bun fmt`, which the earlier pin, 1.3.14, does not provide. Lockfile compatibility alone did not require the bump (see the measurement above).
- Workflows do not pass `bun-version` (or `bun-version-file`) to `setup-bun`; the action reads `packageManager`.
- `scripts/workflows.test.ts` asserts that no workflow sets `bun-version`, and that `packageManager` matches `^bun@\d+\.\d+\.\d+$` (a malformed field would make `setup-bun` fall back to `latest` silently).
- The contract: `bun install --frozen-lockfile` under the pinned version must succeed on every workflow. A developer may run a newer Bun locally; if the lockfile that Bun writes is not accepted by the pin, `Validate ✅` fails on that PR, and the fix is either to regenerate with the pinned version or to bump the pin in the same PR (a `build:` or `ci:` commit, never silently inside a feature).
- Bumping the pin is a deliberate commit that states why, and the lockfile is regenerated with the new pin in that commit.

## Alternatives rejected

- **Literal pins in each workflow** (status quo): five places, already drifted once.
- **`.bun-version` file**: equivalent single source but one more file, and no tool other than `setup-bun` reads it here.
- **`engines.bun`**: a range, not a pin; `setup-bun` reads it only when `packageManager` is absent.
- **Enforcing the version on laptops** (Corepack-style): Bun is not managed by Corepack (from memory), and the owner's hub treats the hook as advice and CI as the enforced gate.
- **Letting CI float to `latest`**: a release would then be built by whichever Bun shipped that morning.

## Consequences

- One line to change when upgrading Bun; Dependabot does not bump `packageManager` for Bun, so the bump is manual and visible.
- A reader of a workflow no longer sees the version inline; they read `packageManager`. The invariant test keeps that the only place.
- Local and CI versions may differ. The frozen install is what makes that acceptable, and it runs on every PR and every release.
- The measured compatibility (1.3.14 reading a 1.4.2 lockfile) is a single data point about two specific versions, not a guarantee about future lockfile format changes. Bun's lockfile carries `lockfileVersion` and `configVersion`; a bump in either is the signal to expect a failed frozen install.

## Non-goals

- Pinning Node (used only by `setup-node` for `npm publish`; Node 22 stays a literal in `release.yml`).
- Caching Bun's install cache in CI (hub measured it as not worth it for materialization-heavy installs; revisit separately).

## Reopen when

- `setup-bun` changes its default resolution order or drops `packageManager` support.
- Bun ships a tool that enforces `packageManager` locally, making a stricter contract possible.
- A frozen install fails in CI after a local regeneration: that is the contract working, and the fix is in the PR; it reopens this ADR only if it happens repeatedly and the team wants the pin to track the newest release automatically.
