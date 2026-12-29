# NIW2-247: AK-02 Core (host adapter, lifecycle, hooks, schema mapping) + waitlist

> Approved spec. Generated from the Linear issue after Cristian's approval and committed before implementation (ADR-0010).
> Path: `docs/specs/NIW2-247-ak-02-core-waitlist.md` · Linear: https://linear.app/niway/issue/NIW2-247 · Approved: 2026-10-10 · Epic: NIW2-245 (Admin Kit v0.1)

## Problem
Every app rebuilds the "enter here" waitlist: the table, the endpoints, the approval step and the trigger that sends the invite.

## Goal
An opinionated core plus the waitlist add-on: migrations, backend logic and admin endpoints, all **customizable in the backend**. Data stays in the host's own database.

## Scope
**In:**
1. **Core:**
   - host adapter interface; Better Auth adapter (server plugin + client plugin);
   - request lifecycle `pending → approved | rejected → completed`;
   - typed hooks;
   - admin check: Better Auth `admin` role, or a custom predicate.
2. **Backend customization (the only customization layer):**
   - `schema` mapping to rename the model and its fields (Better Auth's `modelName` / `fields` convention);
   - `additionalFields`: extra typed fields (string, number, boolean, date, enum) that are stored, validated, sent in hooks and listed in the panel;
   - relations: the entry links to the host's `user` when one exists. `references` lets an extra field point to a host model id;
   - `actions`: named admin actions declared in the backend (`{ id, label, bulk?, handler }`). The panel renders them as buttons with no UI code.
3. **Waitlist:**
   - model `waitlistEntry { id, email, source, locale, status, position, userId?, ...additionalFields, createdAt, decidedAt }`;
   - public endpoints: `join` (idempotent per normalized email), `status`;
   - admin endpoints: `list` (filter, sort, paginate), `stats`, `approve`, `reject`, bulk approve/reject, `runAction`;
   - hooks: `onJoin`, `onApprove`, `onReject`, `onComplete`. On sign-up with the same email, the entry completes and links to the user.
4. **Anti-abuse:** a honeypot field, per-IP rate limit through Better Auth's rate limiter, and email normalization.
5. **Migrations:** the schema is generated through the Better Auth CLI (`generate` / `migrate`), honoring the custom names.

**Out of scope:**
- UI (NIW2-249).
- Sending email (done in the host's hook).
- Referrals and position boosts.

## Functional requirements
1. Renaming the model or fields changes the generated schema and the queries, but never the API shape.
2. `additionalFields` are validated on `join` (zod), stored, returned by `list`, and passed to hooks.
3. Admin endpoints return 403 for non-admins.
4. Each hook fires exactly once per transition.

## Technical considerations
- Test utils: a Better Auth test instance on in-memory SQLite, plus a Drizzle (pg) schema snapshot.
- Read `better-waitlist` (community plugin) for prior art; don't depend on it.

## Acceptance criteria
- [ ] Tests cover idempotent join, custom names, additional fields, relation to user on sign-up, 403 for non-admin, hooks fired once, and bulk actions.
- [ ] Generated Drizzle and Prisma schemas are snapshotted.
- [ ] The playground waitlist works end to end through API calls.

## Dependencies
- Blocked by NIW2-246. Blocks NIW2-248, NIW2-250, NIW2-249 (panel data).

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
