# NIW2-250: AK-05 CLI: init, add, doctor

> Approved spec. Generated from the Linear issue after Cristian's approval and committed before implementation (ADR-0010).
> Path: `docs/specs/NIW2-250-ak-05-cli.md` · Linear: https://linear.app/niway/issue/NIW2-250 · Approved: 2026-10-10 · Epic: NIW2-245 (Admin Kit v0.1)

## Problem
Wiring the server plugin, the client plugin, migrations and the panel route by hand is the friction people give up on.

## Goal
`admin-kit` CLI (tsdown, package `bin`) that installs the three layers (panel, migrations, backend logic) into an existing app, and checks them.

## Scope
**In:**
1. `init`:
   - detect the framework (TanStack Start, Next.js, Hono), the ORM (Drizzle, Prisma, Kysely) and the Better Auth config location;
   - add the core config.
2. `add <addon>` (`waitlist`, `early-access`):
   - add the server and client plugins;
   - generate the migration through the Better Auth CLI;
   - mount the admin route;
   - drop an example `<WaitlistForm />`.
3. `doctor`: check versions, missing tables or columns, and that the admin route requires the admin role.
4. Every write shows a diff and asks to confirm. `--yes` skips the prompt for agents and CI.

**Out of scope:**
- `ui add` / eject. For what a host may change in the UI today, see the [admin panel feature doc](../features/admin-panel.md#decisions).
- Convex/Firebase hosts.
- Scaffolding a new app.

## Functional requirements
1. Code edits are AST-based (magicast or ts-morph). When a file's shape is unknown, the CLI prints exact manual instructions instead of guessing.
2. `doctor` exits non-zero when something is missing.

## Acceptance criteria
- [ ] Scripted test: a fresh TanStack Start + Drizzle + Better Auth app, then `init` + `add waitlist`, gives a working waitlist and panel.
- [ ] No write happens without a diff unless `--yes` is passed.
- [ ] `doctor` reports missing tables (tested).

## Dependencies
- Blocked by NIW2-247.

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
