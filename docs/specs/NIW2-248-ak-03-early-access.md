# NIW2-248: AK-03 Early-access add-on (feature/alpha lists, approve, typed flag)

> Approved spec. Generated from the Linear issue after Cristian's approval and committed before implementation (ADR-0010).
> Path: `docs/specs/NIW2-248-ak-03-early-access.md` · Linear: https://linear.app/niway/issue/NIW2-248 · Approved: 2026-10-10 · Epic: NIW2-245 (Admin Kit v0.1)

## Problem

To let users try an alpha or a new feature, every app hand-rolls a list, the approvals and a flag check.

## Goal

An add-on that reuses AK-02's core and backend customization. Signed-in users request a named feature, the admin approves, and the app checks a typed flag.

## Scope

**In:**

1. **Config:** `earlyAccess({ features: ["cloud-beta", "alpha"], autoApprove?, schema?, additionalFields?, actions? })`.
2. **Model:** `earlyAccess { id, userId, feature, status, note?, ...additionalFields, createdAt, decidedAt }`, with a relation to `user`.
3. **Endpoints:**
   - user: `request`, `status`;
   - admin: `list`, `approve`, `reject`, `revoke`, `grant` (add someone directly), bulk actions, `runAction`.
4. **Flag helpers:** `hasEarlyAccess(userId, feature)` on the server and `useEarlyAccess(feature)` on the client, typed from the `features` config.
5. **Hooks:** `onRequest`, `onApprove`, `onReject`, `onRevoke`.

**Out of scope:**

- Percentage rollouts and A/B tests.
- Anonymous requests (use the waitlist for those).
- UI (NIW2-249).

## Functional requirements

1. Unknown feature names fail type-checking and are rejected at runtime.
2. `hasEarlyAccess` reflects approve, revoke and grant immediately.

## Technical considerations

- Shares the lifecycle, admin check, schema mapping and actions from `core`.

## Acceptance criteria

- [ ] Tests cover typed features, approve/revoke/grant, hooks and the 403 path.
- [ ] The playground has a gated demo route.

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

| Date       | Change                                                      | Approved by |
| ---------- | ----------------------------------------------------------- | ----------- |
| 2026-10-10 | Initial approval ("ya armarlos y ve pasando cosas a ready") | Cristian    |
