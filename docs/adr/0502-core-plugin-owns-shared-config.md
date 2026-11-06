# ADR 0502: A core plugin `adminKit()` owns what the add-ons share

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-308-ak-14-data-model.md`, D1b)

## Context

Until now each add-on is a self-contained Better Auth plugin with its own options (`isAdmin`,
`adminRoles`, `schema`, hooks, actions). The data-model redesign introduces things no single add-on
can own: the table prefix (ADR 0501), the audit log table (ADR 0505) and, with NIW2-303, the default
admin check. If two add-ons each declared the `auditLog` model, Better Auth's `mergeSchema` would merge
their fields and let the last `modelName` win silently; a prefix given to one add-on and not the other
would split the kit's tables across two namespaces with no error. `packages/core` exists as a
workspace package, but it is a library the add-ons import, not a plugin the host installs; it has no
place in the auth context to hold runtime configuration.

Better Auth plugins can read the other installed plugins and their options from the auth context in
`init` (`context.options.plugins`), which is how the add-ons can find the core plugin at startup.

## Decision

1. Add a Better Auth plugin `adminKit(options)` exported from `@niway/admin-kit` (the root export).
   It owns: `tablePrefix`, the `auditLog` model and its endpoints (`GET /admin-kit/audit`), the default
   admin check (`isAdmin`, `adminRoles`; semantics defined by NIW2-303), and future shared pieces.
2. Each add-on requires it: at `init`, an add-on looks the core plugin up in the installed plugins and
   throws a construction-time error naming the fix (`plugins: [adminKit(), waitlist()]`) when it is
   missing. Add-ons read the prefix from it to compute their `modelName`.
3. Add-on-level `isAdmin` / `adminRoles` stay as per-add-on overrides for compatibility; the core
   plugin supplies the default.
4. `admin-kit init` installs the core plugin; `admin-kit add <addon>` adds it when it is missing.

## Alternatives rejected

- **Per-add-on options for everything, audit table declared by each add-on:** gives up a single owner
  for shared tables; disagreements between add-ons are silent (`mergeSchema` last-wins).
- **A shared config object passed into each add-on (`waitlist({ kit })`):** gives up Better Auth's
  ability to see the shared pieces (no shared schema contribution, no shared endpoints) and puts the
  same object in N places; a forgotten `kit` on one add-on recreates the split-prefix bug.
- **Environment variable or module-level singleton for the prefix:** gives up testability (two
  instances in one process) and explicitness.
- **Fold everything into the waitlist plugin as "the first one":** gives up a host that wants early
  access without a waitlist.

## Consequences

- One more line in the host's `plugins` array and one more concept in the getting-started page.
- A host that forgets the core plugin gets a clear error at construction, not a half-working install.
- The kit gains a natural home for shared endpoints (audit listing, a future `/admin-kit/health` for
  `doctor --url`) without inventing a cross-plugin protocol.
- `packages/core` keeps its role as the shared library; the core plugin is a thin Better Auth wrapper
  over it. The published root export `@niway/admin-kit` grows by one function.
- Add-on `init` ordering: Better Auth initialises plugins in array order; the add-ons must look the
  core plugin up by id rather than assume it already ran, so `[waitlist(), adminKit()]` also works.

## Non-goals

- Moving add-on-specific options (features, honeypot, rate limits, hooks, actions) into the core
  plugin.
- A plugin registry or discovery mechanism beyond "find the plugin with id `admin-kit`".
- Owning the admin panel's configuration (app name, logo, locale), which stays a panel prop.

## Reopen when

- Better Auth offers a first-class way for plugins to share configuration or declare a dependency on
  another plugin; then the lookup-by-id becomes that mechanism.
- The kit gains a second host adapter (not Better Auth): the shared configuration then needs a
  host-neutral home and this plugin becomes the Better Auth binding of it.
- Hosts consistently install exactly one add-on and the extra plugin is the most-reported friction in
  `init`; then re-evaluate folding the core into a single-add-on fast path.
