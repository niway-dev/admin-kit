# Admin Kit: agent rules

`niway-admin-kit` is a **public** package on npm, licensed Apache-2.0: opinionated product subsystems (waitlist, early access) shipped as an admin web panel, migrations and backend logic. `niway-admin-kit-convex`, public too, is the kit as a Convex component. The other workspace packages are private. Better Auth is the first host, behind a host adapter. Specs live in `docs/specs/`; the approved spec for a ticket is the contract.

## Layout

- `packages/core`, `waitlist`, `early-access`, `ui`, `admin`, `cli`: **private** workspace packages (`@admin-kit/*`). Their `exports` point at `src`.
- `packages/admin-kit`: **published** as `niway-admin-kit`. tsdown bundles the private packages into it. Its `src/*.ts` files are one-line re-exports; each is a tsdown entry and a subpath export.
- `packages/convex`: **published** as `niway-admin-kit-convex`, a thin Convex component (the kit's tables and store) over `niway-admin-kit/adapters/convex`. Domain logic stays in the kit. It shares one version and one `v*` tag with `niway-admin-kit`.
- `packages/config`: shared `tsconfig.base.json`.
- `apps/documentation`: landing page and Astro Starlight docs. `apps/playground`: TanStack Start + Hono + Drizzle (SQLite) + Better Auth.

## Rules

- **Build with tsdown.** No tsc emit, no other bundler. The one exception is `packages/convex`, built with `tsc` as Convex Component Authoring does: Convex names a component's functions after its files, so the build emits one file per source file. Its `_generated/` files are committed because `convex codegen` needs a deployment; after changing the component, regenerate them with `bun run build:codegen` in `packages/convex`.
- **Publish to public npm with provenance, from the packed tarball.** `niway-admin-kit` and then `niway-admin-kit-convex` publish through `.github/workflows/release.yml` on a release tag, each from the tarball `bun pm pack` produces, with `publishConfig` set to `access: public` and `provenance: true`. It authenticates with npm trusted publishing (GitHub OIDC, Node 24); no npm token is stored anywhere, and `workflows.test.ts` fails if one comes back. `exports.test.ts` fails if anything in the repository references GitHub Packages.
- Workspace packages stay `"private": true`. Only `packages/admin-kit` and `packages/convex` are not, and `exports.test.ts` fails on any other.
- Add a subpath export by adding a `src/<name>.ts` file, a tsdown entry, an `exports` entry and a row in the package README, in the same change.
- React and Better Auth are **peer** dependencies of `niway-admin-kit`, and Convex is one of `niway-admin-kit-convex`; never bundle them.
- `dist/up/` is the exception: its panel is a static browser file that bundles React on purpose, so "never bundle React" covers the importable modules. `exports.test.ts` fails when `dist/up/` reaches 1 MB.
- Conventional Commits drive release-please. `docs:` and `chore:` cut no release; a change that must ship needs `fix:` or `feat:`.
- Merging the rolling release PR **is** releasing. Never merge it, never publish from a laptop. The one exception is the `0.0.0-stage` stub the owner publishes once to claim each package name on npm, because npm trusts a publisher only for a package that exists.
- `packages/admin-kit`'s build needs no heap flag and peaks at about 1.2 GB. Its `tsconfig.json` lists every bundled workspace source as a root of one TypeScript program; the declaration bundler opens a fresh program (about 500 MB each) for any module that is not a root and keeps them all, so a missing root once meant 16 programs and an 8 GB build that CI killed. `exports.test.ts` fails when a bundled source is not a root. Never raise `--max-old-space-size` to fix a build: measure the phases first. TypeScript `include` does not expand `{a,b}` braces. Keep `dts.eager`: without it the private packages emit empty `.d.ts` files.
- Code, comments, docs and commit messages are in English.

## Commands

- `bun install --ignore-scripts` in an agent worktree: the `prepare` script runs `lefthook install`, which writes hooks into the shared `.git`.
- `bun run dev` boots the playground on http://localhost:3000. `bun run docs` runs the docs.
- `bun run verify` is the gate and mirrors CI: lint + format check, build, types, tests. Run it before any PR.
- `bun run check` fixes lint and formatting.
- `bun run test:bun` runs the same tests under `bun test`, after `bun run build` (tested on Bun 1.5.0). Vitest stays the gate: Bun prints `() => new Date()` as `() => new Date`, Better Auth's generator looks for the former, and the Drizzle schema it returns loses the `createdAt` defaults, so 14 snapshot tests fail. Never update a snapshot from Bun.
