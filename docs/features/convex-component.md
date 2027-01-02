---
title: Convex component
description: niway-admin-kit-convex, the kit as a Convex component - isolated tables and two store functions, with all domain logic left in niway-admin-kit.
lastVerified: 2027-01-01
status: active
paths:
  - packages/convex
  - packages/core/src/adapters/convex.ts
---

> The component is on `main` since PR #111. The shared release (PR #113) and the CLI support
> (PR #114) ship separately; this page describes `main` with all three.

## What it does

A Convex app installs `adminKit` and gets the tables for waitlist, early access, feature flags and
People in a namespace of their own, outside its schema. It mounts the routes in its own
`convex/http.ts` and shows the same `<AdminPanel />` as every other host. The operator guide is the
[Convex page](../../apps/documentation/src/content/docs/convex.md).

## How it works

1. `packages/convex/src/component` is `defineComponent('adminKit')`, a schema from
   `defineConvexTables` over the four add-ons' models, and two functions, `store.read` and
   `store.write`, over `createConvexInternalStore`.
2. In the host, `createConvexComponentStore(components.adminKit)` is `createConvexBridgeStore` with
   those two references. `convexHost` and `mountConvexHttpRoutes` are re-exported unchanged, so a
   request runs `executeRoute` (rate limit, captcha, admin check, validation) in the app.
3. The host's `additionalFields` on `waitlistEntry` and `earlyAccess` go in one record column,
   `extra`, and are filtered and sorted like declared fields.
4. `admin-kit add` registers the component in `convex.config.ts` and prints `identity.ts`,
   `http.ts` and the panel; `doctor` checks them (`cli.md`).
5. The package is built with `tsc`, one file per source file, and publishes with `niway-admin-kit`
   from one `v*` tag, the kit first.

## Contracts

- **The component checks no caller.** `store.read` and `store.write` are reachable by the parent
  app only, never by a browser. The app calls them behind `executeRoute` + `requireAdmin` and never
  re-exports them from a public function.
- **No domain logic in `packages/convex`:** services, routes, hooks and UI stay in
  `niway-admin-kit`.
- **One version:** `niway-admin-kit-convex` depends on the `niway-admin-kit` released with it.
- **The schema is fixed at publish time:** all four add-ons' tables, with their default names.

## Decisions

- **A thin component over the shipped adapter, not a native Convex rewrite.** A component gives
  isolated tables and a `convex.dev/components` listing; the adapter already implements the store,
  so domain code exists once. _Rejected:_ native Convex functions per add-on, which duplicate
  every service; adapter only, with the kit's tables in the host's schema (still supported).
  _Reopen when:_ a feature needs Convex reactivity or indexes that `StorePort` cannot express.
- **One repository, one version, one `v*` tag for both packages.** The component runs the kit's
  store, so a version skew is a bug with no error message. _Rejected:_ a separate repository, or
  component-prefixed tags with independent versions. _Reopen when:_ the component must release
  without the kit, for example for a breaking `convex` change.
- **Host fields go in an `extra` record, not in generated columns.** A component's schema cannot be
  built from the host's configuration. _Rejected:_ no `additionalFields` on Convex; a forked
  component per host. _Reopen when:_ a host needs an index or uniqueness on one of them.
- **The CLI edits `convex.config.ts` only and prints the rest.** Registration has one known shape;
  identity and HTTP routing are the app's own. _Rejected:_ writing `http.ts`, which hosts already
  fill with their routes. _Reopen when:_ the printed wiring proves error-prone.

## Gotchas

- Convex filters, sorts and counts here in memory over what an index selects, so per-function read
  limits bound table size. `memoryRateLimit` does not hold across isolates.
- `extra` fields have no index, and their names cannot start with `$` or `_`.
- An HTTP action reads the caller from `Authorization: Bearer`, not from the app's cookies: the
  panel's client has to send the Convex token.
- `convex-test` does not enforce every production limit. A packed-tarball run against a local
  backend passed before PR #111; no hosted cloud deployment has been checked.
- `_generated/` is committed. After changing the component run `bun run build:codegen` in
  `packages/convex` (it worked with the root `esbuild` override, 0.28.2).
- `src/test.ts` lists the component's modules by hand: a new module with functions goes there.
