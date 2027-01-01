---
title: Action permissions
description: An optional server map from the host's roles to the admin operations each may run.
lastVerified: 2027-01-01
paths:
  - packages/core/src/permissions.ts
  - packages/core/src/router.ts
  - packages/core/src/adapters
  - packages/waitlist/src/definition.ts
  - packages/early-access/src/definition.ts
  - packages/features/src/definition.ts
  - packages/people/src/definition.ts
  - packages/admin/src/use-addons.ts
---

## What it does

A host chooses what its existing admins may do, for example "support can invite users and view
accounts". It passes `permissions`, a map from role names to operation ids, to each add-on or to
the Hono or Convex adapter. Without a map every admin may do everything.

## How it works

1. The admin check (`adminRoles`, `isAdmin` or `access`) runs first and is unchanged.
2. The input is validated, then the shared route runner compares the route's operation with the
   grants of all the caller's comma-separated roles. A refusal is `403 OPERATION_DENIED`, before
   any target is read or handler runs. The map and the role are read on every request.
3. Ids are `<module>.<operation>` (`ADMIN_OPERATIONS`) and `<module>.action.<id>` for custom
   actions. Single and bulk routes share one id.
4. With a map, each config route returns the caller's `operations` and only the actions it may
   run. The panel hides the other controls, and hides a module whose config it is refused.

## Decisions

- **Roles stay the host's; the map is configuration.** No role table, editor or assignment API.
  _Rejected:_ a kit role directory, a second source of truth for accounts. _Reopen when:_ a host
  has to change grants without a deploy.
- **A map denies whatever it does not name**, including a route without an operation.
  _Rejected:_ allow by default, where a new route would be open to every admin. _Reopen when:_
  never for built-in routes.
- **`'*'` covers people only; a machine caller needs each id listed.** _Rejected:_ one meaning
  for every caller, which hands a token whatever its role name grants people. _Reopen when:_
  token permissions are declared apart from roles.
- **`OPERATION_DENIED` is its own 403 code** so the panel can hide one module and still treat any
  other 403 as the whole panel being off limits. _Rejected:_ a hidden-modules endpoint.
  _Reopen when:_ the kit has one shared config route.
- **Impersonation is not an operation and is not built.** _Rejected:_ acting as another user from
  the panel. _Reopen when:_ the owner asks for it with an audit design.

## Gotchas

- A module appears in the panel, and in the CLI, only with `<module>.read`; a write grant alone
  still works for a direct request.
- A role such as `support` must also pass the admin check: add it to `adminRoles`.
- `tokenIdentity` gives its users the role `admin` by default, so a map with
  `admin: ['*']` leaves the CLI with nothing. Give the token its own role.
- Convex takes the map as `runtime.permissions`, Hono as an adapter option.
