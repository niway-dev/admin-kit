---
title: People and host database adapters
description: One Admin Kit over the host's own database (relational or Convex), interface-first adapters, and the People add-on (accounts, invitations, and open host slots for plans and business data).
lastVerified: 2027-01-01
paths:
  - packages/core/src/ports.ts
  - packages/core/src/host.ts
  - packages/core/src/router.ts
  - packages/core/src/actions.ts
  - packages/core/src/adapters/convex.ts
  - packages/people/src
  - packages/convex
  - packages/admin/src/panel.tsx
  - packages/admin/src/people-section.tsx
  - packages/ui/src/public.ts
  - packages/ui/src/primitives/entity-list.tsx
---

## What it does

Admin Kit keeps all its logic in **one package (`niway-admin-kit`)** and runs against **the host's own database**, never a separate database and never a database-specific fork of the kit. Every persistence, identity, and transport concern is a small TypeScript interface (a port); each stack (Better Auth, Drizzle/SQL, Convex, or a custom host) provides its own implementation.

On top of those interfaces, the `people` add-on brings **accounts (active, inactive, blocked) and optional invitations** into one panel section, while leaving **business data** (plans, subscriptions, storage quotas, seats) as an open host entry point: the host supplies per-user data and actions, and the kit renders them inside a clean, consistent UI without owning billing.

## How it works

### 1. Interface-first host adapters (same database, any stack)

Admin Kit's add-ons never talk to SQL, Drizzle, Better Auth, or Convex directly. They call narrow interfaces in `packages/core/src/ports.ts` and `packages/core/src/host.ts`:

- **`StorePort` / `RecordStore`:** CRUD, filtering, counting, and compare-and-set updates against the host's database.
- **`SchemaPort`:** turns each add-on's `ModelDefinition[]` into the host's native table and index definitions (Drizzle tables, Better Auth schema, or Convex `defineTable` definitions).
- **`IdentityPort`:** resolves the caller (`getUser`) and individual user lookups (`findUserById`, `findUserByEmail`, `findUsersByIds`, `searchUsers`).
- **Transport adapter:** mounts each add-on's `RouteDefinition[]` and runs every request through `executeRoute` (`rateLimit -> captcha -> auth / requireAdmin -> validation -> handler`).

Each stack implements those interfaces once under `niway-admin-kit/adapters/*`:

- **Relational hosts:** `adapters/better-auth`, `adapters/drizzle` + `adapters/hono`.
- **Convex hosts:** the `niway-admin-kit-convex` component, or `adapters/convex` directly, providing:
  1. `defineConvexTables(models, builders, overrides)` to emit Convex `defineTable` schemas and indexes in the host's own `convex/schema.ts`.
  2. Internal database handlers (`internalQuery` / `internalMutation`) implementing `StorePort` inside the host's Convex deployment.
  3. An `httpAction` handler/router mounted in `convex/http.ts` that runs `executeRoute` + `requireAdmin` before invoking any internal function.

### 2. Security boundary for Convex (and any HTTP host)

1. `AdminPanel` calls the kit's HTTP routes (e.g. `convex/http.ts` or an app proxy forwarding the caller's verified session/token).
2. `executeRoute` resolves the caller through `IdentityPort.getUser(ctx, { authoritative: true })` and runs `requireAdmin` (admin role check or access policy chain).
3. Unauthenticated or non-admin requests stop at `401` / `403` before touching the store.
4. Only after authorization passes does the adapter call Convex `internalQuery` / `internalMutation` functions. Because `internal*` functions cannot be invoked directly from the browser or public internet, no external caller can mutate Admin Kit state by hitting an endpoint directly.

With the component, step 4 calls `components.adminKit.store.read` / `write`. Inside a component a `query` or `mutation` is reachable by the parent app only, never from a browser, and checks no caller: the host still runs `executeRoute` + `requireAdmin` in `convex/http.ts` first.

### 3. The `people` add-on (accounts + invitations + open host slots)

Instead of splitting user management and invitations across two systems (one in Admin Kit and one hand-rolled in each app), `people` unifies them over two narrow interfaces:

- **Accounts:** read from the host's existing user table through `UserDirectoryPort` (`listUsers`, optional `setUserStatus`). Admin Kit never creates a duplicate user table.
- **Invitations (optional module inside `people`):** when enabled, adds an invitations table in the host's own database with states (`pending`, `accepted`, `revoked`, `expired`), optional email delivery via `EmailPort`, and sign-up link support for open or invite-only servers.
- **Open entry for business data (plans, subscriptions, storage):**
  - **Backend:** the host passes a batched `enrich(ctx, users)` callback (one query per page, no N+1) plus host-declared `AdminAction` items (e.g. `change-plan`, `open-in-stripe`).
  - **UI layout:** top compact `Invitations` and `Pending` tiles (`StatTile` / `TileRow`), compact CTA bar (`+ Invite people` dialog, copy sign-up link, view pending), clean avatar-led user rows with an open right-side host slot, and a detail `Drawer` with an open host detail slot.

## Contracts

- **Single host database:** every Admin Kit table and query runs in the host's own database. The kit never provisions or requires an external Admin Kit database.
- **One home for the code, multiple adapters:** domain logic, services, routes, hooks, UI and CLI live in `niway-admin-kit`. `niway-admin-kit-convex` is a thin component shell (`defineComponent('adminKit')`, static schema, `read` / `write`) over `niway-admin-kit/adapters/convex`, from the same repository and version. No separate repository.
- **Never expose public mutations for admin writes:** in Convex, every `StorePort` and `UserDirectoryPort` write runs through an `internalMutation`, the component's app-only `mutation`, or an explicitly admin-checked server path, never an unguarded public `mutation`.
- **No billing schema in Admin Kit:** plans, subscriptions, prices, and quotas stay in host tables and enter `people` strictly through `enrich`, `actions`, and UI render slots.
- **No N+1 enrichment:** `enrich(ctx, users)` is called once per page of users, never once per row.

## Decisions

- **Enforce architecture decisions in `docs/features/` instead of new ADRs.** Feature docs stay next to the paths they govern and keep contracts, decisions, and gotchas in one place. Existing files in `docs/adr/` remain historical reference.
  _Rejected:_ opening a new ADR series for Convex and People.
  _Reopen when:_ a cross-repo RFC process requires standalone numbered records.
- **All code in `niway-admin-kit`; Convex adds only a thin component package.** The panel, UI primitives, HTTP client, access policies, lifecycle hooks, and add-on logic are database-agnostic. `niway-admin-kit-convex` exists so Convex hosts get isolated tables and a `convex.dev/components` listing without duplicating any of it ([details](convex-component.md)).
  _Rejected:_ a separate Convex kit with its own domain code.
  _Reopen when:_ Convex's runtime diverges so far that `AddonDefinition` cannot share routes or services with relational hosts.
- **Convex runs the kit inside `convex/http.ts` (`httpAction`) + `internal*` functions, not through an external HTTP bridge.** Running inside Convex removes an extra server hop, avoids holding a Convex admin/deploy key in a separate API server, and guarantees every write stays behind `executeRoute` + `requireAdmin`.
  _Rejected:_ a separate proxy server fetching Convex over HTTP with a deploy key.
  _Reopen when:_ a host cannot expose `convex/http.ts` and must terminate all HTTP traffic at a custom gateway.
- **Accounts and invitations belong together in `people`, not in two separate systems.** Running waitlist/features in Admin Kit while hand-rolling invitations and accounts per app duplicates storage, email, auth, and UI work. Invitations stay optional inside `people` for apps that do not use them.
  _Rejected:_ keeping invitations and accounts permanently outside the kit as ad-hoc host sections.
  _Reopen when:_ invitations require a standalone lifecycle completely unrelated to the user directory.
- **Plans, subscriptions, and quotas enter through open host slots, never a kit billing schema.** Billing models differ widely across products. An open `enrich` + `actions` + UI slot contract lets every host display and operate plans cleanly without coupling Admin Kit to any billing provider.
  _Rejected:_ adding `plan` / `subscription` tables or a Stripe adapter to Admin Kit.
  _Reopen when:_ multiple host apps converge on an identical billing schema worth standardizing as a separate optional add-on.
- **Compact top summary + CTA bar + avatar-led rows instead of stacked forms and raw tables.** Stacking an always-open invite form and empty invitations table above accounts buries the primary daily workflow and forces destructive actions into noisy per-row buttons.
  _Rejected:_ keeping the invite textarea and pending table permanently expanded above the accounts list.
  _Reopen when:_ an invite-only host needs bulk inviting as the primary screen rather than account management.

## Gotchas

- **Convex is not SQL:** Convex has no arbitrary `WHERE ... LIKE '%q%'` or SQL `OFFSET`. `adapters/convex` emits explicit indexes from `ModelDefinition` into `convex/schema.ts`, and large tables may eventually need optional cursor pagination alongside `offset`.
- **Do not confuse `IdentityPort` lookups with a directory:** an external edge identity provider may implement `getUser` without being able to list all users, so `UserDirectoryPort` stays a separate capability.
- **An `enrich` failure must not break the user list:** if a host's billing lookup fails or times out, `people` still renders the base user list with a non-blocking warning.
