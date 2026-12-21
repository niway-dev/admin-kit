# Admin Kit: agent rules

`@niway/admin-kit` is a **public** package on npm, licensed Apache-2.0: opinionated product subsystems (waitlist, early access) shipped as an admin web panel, migrations and backend logic. Only the workspace packages are private. Better Auth is the first host, behind a host adapter. Specs live in `docs/specs/`; the approved spec for a ticket is the contract.

## Layout

- `packages/core`, `waitlist`, `early-access`, `ui`, `admin`, `cli`: **private** workspace packages (`@admin-kit/*`). Their `exports` point at `src`.
- `packages/admin-kit`: the **only published package**, `@niway/admin-kit`. tsdown bundles the private packages into it. Its `src/*.ts` files are one-line re-exports; each is a tsdown entry and a subpath export.
- `packages/config`: shared `tsconfig.base.json`.
- `apps/documentation`: Astro Starlight docs. `apps/playground`: TanStack Start + Hono + Drizzle (SQLite) + Better Auth.

## Rules

- **Build every package with tsdown.** No tsc emit, no other bundler for the kit's packages.
- **Publish to public npm with provenance, from the packed tarball.** `@niway/admin-kit` publishes through `.github/workflows/release.yml` on a release tag, from the tarball `bun pm pack` produces, with `publishConfig` set to `access: public` and `provenance: true`. `exports.test.ts` fails if anything in the repository references GitHub Packages.
- Workspace packages stay `"private": true`. Only `packages/admin-kit` is not.
- Add a subpath export by adding a `src/<name>.ts` file, a tsdown entry, an `exports` entry and a row in the package README, in the same change.
- React and Better Auth are **peer** dependencies of the published package; never bundle them.
- Conventional Commits drive release-please. `docs:` and `chore:` cut no release; a change that must ship needs `fix:` or `feat:`.
- Merging the rolling release PR **is** releasing. Never merge it, never publish from a laptop.
- `packages/admin-kit`'s build needs no heap flag and peaks under 1 GB. Its `tsconfig.json` lists every bundled workspace source as a root of one TypeScript program; the declaration bundler opens a fresh program (about 500 MB each) for any module that is not a root and keeps them all, so a missing root once meant 16 programs and an 8 GB build that CI killed. `exports.test.ts` fails when a bundled source is not a root. Never raise `--max-old-space-size` to fix a build: measure the phases first. TypeScript `include` does not expand `{a,b}` braces. Keep `dts.eager`: without it the private packages emit empty `.d.ts` files.
- Code, comments, docs and commit messages are in English.

## Workflow

- Never push directly to `main` and never merge a pull request. Work on a branch or worktree, push that branch, and open a PR for every change, including docs and CI.
- Read `docs/features/` and `docs/specs/` before changing behavior; the approved spec for the ticket is the contract. Use the cs-tack skills for the flow: `cs-kitchen` for design, `cs-gsd` for a defined task, `cs-cook` to build, `cs-write-handoff` for the PR description, and `cs-review-loop` for the pre-PR review.
- Validation runs `bun run verify` on the final clean head. Capture its real exit code; never hide a red check.
- Before opening or updating a PR, run the independent verification review once: a read-only brief with `<base>..HEAD` and the acceptance criteria only, never the author's summary. Use `antigravity/gemini-4-neon` at `medium` or `codex/gpt-6.3-astra` at `low` (this repository's reviewer choice). Fix blockers and should-fix findings, then re-run `bun run verify`. Record the reviewer, model, and each finding's outcome in the PR's `### Review` comment; an unavailable or silent reviewer is not a pass. Do not send the diff for a second review pass.

## Commands

- `bun install --ignore-scripts` in an agent worktree: the `prepare` script runs `lefthook install`, which writes hooks into the shared `.git`.
- `bun run dev` boots the playground on http://localhost:3000. `bun run docs` runs the docs.
- `bun run verify` is the gate and mirrors CI: lint + format check, build, types, tests. Run it before any PR.
- `bun run check` fixes lint and formatting.
