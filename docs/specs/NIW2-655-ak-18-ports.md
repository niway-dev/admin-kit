# NIW2-655: AK-18 Ports: identity, store, transport and schema behind interfaces

> **Proposed spec, not approved.** Design only; no second adapter is built here (owner decision 2026-11-05).
> Path: `docs/specs/NIW2-655-ak-18-ports.md` · Linear: https://linear.app/niway/issue/NIW2-655 ·
> Epic: NIW2-245 (Admin Kit v0.1) · ADR: `docs/adr/0801` (Proposed; NIW2-655 owns the 0801+ range)

## One-minute block

**Summary.** The kit says "Better Auth is the first host, behind a host adapter", and that is half
true: identity and storage already go through `HostAdapter` (`getUser`, `store`), but every add-on is
still a Better Auth plugin by shape: routes are `createAuthEndpoint`, the schema is `mergeSchema`, the
context is `GenericEndpointContext`. This spec names the **four ports** an add-on depends on
(Identity, Store, Transport, Schema), shows how the current code maps onto them, and defines the
refactor so that no add-on imports `better-auth` outside an adapter file. Better Auth remains the
complete, first-class adapter and the only one in 0.x. Clerk, Auth0 or a bare Hono router come as one
adapter at a time, built as proof when someone needs it, never speculatively.

| #   | Decision                                                                                                                                                                                                                                                                                        | Why                                                                                                          | ADR                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| D1  | Four ports in `@admin-kit/core`: `IdentityPort` (`getUser`, `adminSince`, `role`, `email`), `StorePort` (`RecordStore` per model, `transaction?`), `TransportPort` (mount `RouteDefinition[]`, read body, query, headers, respond), `SchemaPort` (declare models, fields, indexes, references). | They are the four things an add-on touches outside itself; naming them is what makes a second host possible. | [0801](../adr/0801-addons-declare-routes-and-schema-in-kit-terms.md) |
| D2  | An add-on exports a framework-neutral **definition**: `{ id, models, routes, hooks, actions }` where a route is `{ method, path, auth: 'public' \| 'user' \| 'admin', input, handler(ctx, input) }`. The Better Auth adapter turns a definition into a plugin.                                  | Today the plugin _is_ the add-on; splitting definition from adapter is the refactor.                         | in 0801                                                              |
| D3  | Better Auth stays the full adapter for all four ports, shipped in the kit and used by the playground, the example and the CLI. No second adapter in this ticket.                                                                                                                                | Owner: "Better Auth first-class citizen"; "not yet" for a second adapter.                                    | in 0801                                                              |
| D4  | The refactor is behaviour-preserving: the public API (`waitlist()`, `earlyAccess()`, `features()`, `adminKit()` returning Better Auth plugins) does not change; snapshots and tests must pass unchanged.                                                                                        | A port refactor that changes what hosts write is a breaking release with no feature behind it.               | none                                                                 |
| D5  | A `better-auth` import outside `packages/*/src/adapters/better-auth*.ts` is a lint error (oxlint `no-restricted-imports` per package).                                                                                                                                                          | The rule is only real if the build enforces it.                                                              | in 0801                                                              |

**Open questions:**

1. Does the Schema port own migrations for non-Better-Auth hosts? _Recommend: no in 0.x (NIW2-308 Q1 says the same); the port declares, the adapter generates._
2. Should the definition's `input` be Zod (today) or Standard Schema? _Recommend: Standard Schema so a host with Valibot or ArkType can validate; Zod implements it._

**Out of scope.** Building Clerk, Auth0, Hono or Drizzle adapters; changing any endpoint path or
response; the CLI's detection of hosts other than Better Auth.

## Failures this must protect against

- The refactor changes a response shape or a status code and the panel or a client breaks.
- A port leaks Better Auth types (`GenericEndpointContext`) and the second adapter cannot satisfy it.
- Two adapters disagree on how `auth: 'admin'` is enforced; the policy chain (ADR 0601) must run in
  the core, not in the adapter.

## Acceptance criteria

- [ ] `packages/core/src/ports.ts` defines the four ports; `HostAdapter` becomes the union of
      Identity and Store and is kept as an alias.
- [ ] Each add-on has `definition.ts` (no `better-auth` import) and `adapters/better-auth.ts`.
- [ ] The lint rule in D5 is on and the build is green.
- [ ] All existing tests and snapshots pass without modification.
- [ ] The docs describe the ports and state that Better Auth is the only adapter.

---

## Mapping of today's code

| Port      | Today                                                                             | After                                                                           |
| --------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Identity  | `HostAdapter.getUser` (`getSessionFromCtx`)                                       | `IdentityPort.getUser`, with `adminSince`, `role`, `email`                      |
| Store     | `HostAdapter.store(ctx, model)` over `ctx.context.adapter`                        | `StorePort.store`, optional `transaction`                                       |
| Transport | `createAuthEndpoint(path, { method, body, query }, handler)` inside each plugin   | `RouteDefinition[]` in the definition; the adapter calls `createAuthEndpoint`   |
| Schema    | `mergeSchema(buildSchema(fields), options.schema)` returning `BetterAuthDBSchema` | `ModelDefinition[]` in the definition; the adapter emits the Better Auth schema |
| Admin     | `requireAdmin(betterAuthHost, ctx, isAdmin)` per endpoint                         | `auth: 'admin'` on the route; the core runs the policy chain                    |

## Refactor plan (units)

1. `ports.ts` and the Better Auth adapter for Identity and Store (rename, no behaviour change).
2. Route definitions for the waitlist; adapter builds the plugin; tests unchanged.
3. Same for early access and features.
4. Schema definitions; snapshot tests prove identical generator output.
5. Lint rule; docs.

## Dependencies

- After NIW2-653 and NIW2-654 (so their code is written once, in the new shape) or before them if the
  owner prefers; not both at once on the same files.
