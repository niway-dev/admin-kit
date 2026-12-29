# NIW2-249: AK-04 StyleX design system + static admin panel (precompiled CSS)

> Approved spec. Generated from the Linear issue after Cristian's approval and committed before implementation (ADR-0010).
> Path: `docs/specs/NIW2-249-ak-04-design-system-admin-panel.md` · Linear: https://linear.app/niway/issue/NIW2-249 · Approved: 2026-10-10 · Epic: NIW2-245 (Admin Kit v0.1)

## Problem
The add-ons need an admin panel and public forms that work immediately, look good, don't collide with the host's CSS, and need no setup.

## Goal
One **opinionated** admin panel and minimal public components, built on our StyleX + Base UI design system and shipped with precompiled CSS. The built-in sections are customized in the backend: they render the add-ons, fields and actions the backend declares. What a host may change in the UI is recorded in the [admin panel feature doc](../features/admin-panel.md#decisions).

## Scope
**In:**
1. **`ui` design system:**
   - StyleX tokens (color, radius, spacing, type), light and dark;
   - Base UI primitives: button, input, select, table, badge, dialog, tabs, toast, empty state, skeleton.
2. **`<AdminPanel client={client} branding={{ appName, logoUrl, accent }} locale="es" />`**, mounted on any host route:
   - one section per enabled add-on, with list, filters, search, status, detail drawer, approve/reject, bulk, stats;
   - columns for `additionalFields`, generated from the backend schema;
   - buttons for backend-declared `actions`, per row and bulk, with confirm and result toast.
3. **Public components:** `<WaitlistForm />` (renders `additionalFields` as inputs) and `<EarlyAccessButton feature="…" />`.
4. **Packaging:**
   - StyleX compiled at our build into `admin.css`;
   - consumers import the component + `@niway/admin-kit/admin.css` with no StyleX/Babel setup;
   - hashed atomic classes, so no collisions with the host.
5. **i18n:** es + en.

**Out of scope:**
- Eject and copy-in blocks. Per-app UI beyond branding was out of scope at approval; see the [admin panel feature doc](../features/admin-panel.md#decisions) for what hosts may add today.
- User management (Better Auth's own dashboard covers it).

## Functional requirements
1. The panel shows only the add-ons enabled in the backend.
2. Adding an `additionalField` or an `action` in the backend shows up in the panel with no UI code.
3. Keyboard accessible, with visible focus states.

## Technical considerations
- References:
  - `shadcn-labs/shadcn-cssinjs` (StyleX on Base UI) and `blenx-ui`;
  - Kaipu's `@kaipu/ui` StyleX setup and its gotchas (babel `dev:false` must match the postcss scanner).
- The panel talks to the backend only through the typed client.

## Acceptance criteria
- [ ] The panel renders correctly inside a Tailwind app and inside a plain-CSS app (screenshots in the PR).
- [ ] An additional field and a custom action declared in the playground backend appear and work in the panel.
- [ ] The consumer needs no StyleX config (verified in the playground with StyleX removed from its build).

## Dependencies
- Blocked by NIW2-246. Uses the NIW2-247 client and schema metadata; it can start on mocks.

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
