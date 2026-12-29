# NIW2-246: AK-01 Monorepo scaffold (Laqi layout, tsdown, private package)

> Approved spec. Generated from the Linear issue after Cristian's approval and committed before implementation (ADR-0010).
> Path: `docs/specs/NIW2-246-ak-01-monorepo-scaffold.md` · Linear: https://linear.app/niway/issue/NIW2-246 · Approved: 2026-10-10 · Epic: NIW2-245 (Admin Kit v0.1)

## Problem
The repo only has an initial commit. The kit has to be consumable by Niway's apps as a package from day one, privately.

## Goal
A monorepo that copies Laqi's layout. Private workspace packages are bundled by tsdown into **one** package, `@niway/admin-kit`, with subpath exports. It is published privately to GitHub Packages.

## Scope
**In:**
- Bun + Turborepo, catalog versions, oxlint + oxfmt, vitest, TypeScript strict, lefthook. Conventional commits.
- Workspace packages, all private:
  - `packages/core` (host adapter, lifecycle, hooks, schema mapping);
  - `packages/waitlist`, `packages/early-access`;
  - `packages/ui` (StyleX design system);
  - `packages/admin` (static panel);
  - `packages/cli`.
- Published package `packages/admin-kit`, built with tsdown (ESM + d.ts):
  - exports `.`, `./waitlist`, `./early-access`, `./client`, `./react`, `./admin`, `./admin.css`;
  - `bin: admin-kit`;
  - `publishConfig.registry` = GitHub Packages.
- release-please + `validate.yml` (verify on PR) + `release.yml`. The publish to GitHub Packages runs only on a release tag.
- `apps/documentation`: Astro Starlight with a getting-started page.
- `apps/playground`: TanStack Start + Hono + Drizzle (SQLite locally) + Better Auth (email/password + admin plugin).
- `LICENSE` AGPL-3.0-only, README, CONTRIBUTING, AGENTS.md / CLAUDE.md (rules: tsdown, no public publish).

**Out of scope:**
- Add-on logic.
- Any public npm publish.

## Functional requirements
1. `bun run verify` runs lint, format check, build, types and tests.
2. `npm pack` on the published package contains `dist` only, and every `exports` entry resolves.
3. The playground boots, and sign-up / sign-in work.

## Technical considerations
- Copy from Laqi: `turbo.json`, `tsdown.config.ts` patterns, `release-please-config.json`, `validate.yml`.
- Better Auth is a `peerDependency`; React is a peer for `./react` and `./admin`.

## Acceptance criteria
- [ ] `bun run verify` is green locally and in CI.
- [ ] `npm pack --dry-run` lists only dist files; a test imports every subpath.
- [ ] The playground runs with `bun run dev`, and auth works.
- [ ] No public publish is configured anywhere.

## Dependencies
- None (first ticket). Blocks NIW2-247, NIW2-249.

## Approved decisions
- **Opinionated product, three layers shipped together:** web panel + migrations + backend logic.
- **UI:** superseded by the [admin panel feature doc](../features/admin-panel.md#decisions): the built-in sections stay static and a host may add its own after them.
- **The backend is where customization lives:** table and field names, relations, extra typed fields, hooks, and admin actions. The panel renders whatever the backend declares, so backend customization shows up in the UI without UI code.
- **Better Auth is the first host** (plugins + client plugins), behind a host adapter. It is not part of the product name.
- **Repo:** `niway-dev/admin-kit`, **private**. License **AGPL-3.0-only** (same as Kaipu); it may change later. Monetization to be decided later.
- **Private distribution:** GitHub Packages, scope `@niway` (`@niway/admin-kit`). No public npm until Cristian decides.
- **Tooling:** Bun + Turborepo, tsdown for every build, release-please, Astro Starlight docs, vitest. Laqi's layout is the template.
- **Design system:** StyleX + Base UI; the CSS is precompiled at our build, so consumers need no StyleX setup.

## Change log
| Date | Change | Approved by |
|---|---|---|
| 2026-10-10 | Initial approval ("ya armarlos y ve pasando cosas a ready") | Cristian |
