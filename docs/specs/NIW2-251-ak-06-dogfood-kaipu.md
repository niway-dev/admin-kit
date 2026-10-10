# NIW2-251: AK-06 Dogfood in Kaipu (waitlist + early access + admin panel)

> Approved spec. Generated from the Linear issue after Cristian's approval and committed before implementation (ADR-0010).
> Path: `docs/specs/NIW2-251-ak-06-dogfood-kaipu.md` · Linear: https://linear.app/niway/issue/NIW2-251 · Approved: 2026-10-10 · Epic: NIW2-245 (Admin Kit v0.1)

## Problem
The kit has to prove itself in a real product before any other app uses it.

## Goal
Kaipu runs the waitlist and early access from `@niway/admin-kit`, and Cristian manages both from the mounted panel.

## Scope
**In:**
1. Install with the CLI:
   - Better Auth config in `apps/server-hono`;
   - panel route + form in `apps/web-hono`.
2. **Waitlist** on the landing; `onApprove` sends the invite through Kaipu's email package.
3. **Early access** feature `cloud-beta`; `onApprove` grants cloud access through Kaipu's existing use case. Coordinate with the cloud-access tickets.
4. **Panel** at `/admin`, restricted to admin. Backend action "Give Pro" calls `grantManualPlan`.
5. Every friction point is filed as a ticket in the Admin Kit project.

**Out of scope:**
- Removing `apps/console` (decide after this ticket).

## Functional requirements
1. Waitlist join → approve → email → sign-up completes the entry.
2. Approving early access enables the cloud beta for that user.

## Technical considerations
- Install from GitHub Packages; Kaipu CI needs a read token.
- Agents never run `db:push` against non-local databases; the PR says "needs db:push by Cristian".

## Acceptance criteria
- [ ] Both flows work locally against a local DB.
- [ ] Friction tickets filed.

## Dependencies
- Blocked by NIW2-248, NIW2-249, NIW2-250.

## Approved decisions
- **Opinionated product, three layers shipped together:** web panel + migrations + backend logic.
- **UI is static** (same panel for everyone). The only UI settings are app name, logo, accent color and locale (es/en). No eject or copy-in registry in v0.x.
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
