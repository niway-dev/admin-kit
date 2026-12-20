# NIW2-308: AK-14 Data model: own namespace, any subject, host methods, audit log

> **Proposed spec, not approved.** Design only: nothing in this document is implemented, and the
> current `main` schema is the one described under "Current state".
> Path: `docs/specs/NIW2-308-ak-14-data-model.md` · Linear: https://linear.app/niway/issue/NIW2-308 ·
> Epic: NIW2-245 (Admin Kit v0.1) · ADRs: `docs/adr/0501`–`0505` (Proposed; NIW2-308 owns the 0501+ range, NIW2-303 uses 0001+, NIW2-304 uses 0101+)

## One-minute block

**Summary.** The kit's tables move into their own namespace (`ak_` prefix, snake_case, configurable),
every add-on points at exactly one host model the host chooses (`subject.model`, default `user`) with a
real foreign key and a `subjectId` column, hosts customize behaviour by passing methods that receive a
typed context (database, resolved subject, acting admin, logger, audit), `before*` hooks can veto a
transition and `on*` hooks run after commit, every transition and every host method run is written to an
append-only `ak_audit_log`, and a small core plugin `adminKit()` owns what the add-ons share (namespace,
audit log, admin check). The CLI gains `schema`, `uninstall` (prints a drop migration, never runs it) and
upgrade-aware `doctor`. All of this ships as one breaking 0.x release with a hand-written migration for
the playground and the example, and `userId` kept as a read alias for one minor.

**Decisions.**

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                      | Why                                                                                                                                                                                                                                                                                                        | ADR                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| D1  | Namespace: configurable `tablePrefix`, default `ak_`; physical names are explicit snake_case set through Better Auth's `modelName`; no kit-only Postgres schema.                                                                                                                                                                                                              | The owner's own rule is "decide the prefix before the first push". Better Auth's `schemaName` moves _all_ auth tables, so a kit-only schema is not reachable through its generators; an explicit snake_case `modelName` is the one spelling every generator (Drizzle, Prisma, Kysely) reproduces verbatim. | [0501](../adr/0501-kit-table-namespace.md)            |
| D1b | A core plugin `adminKit()` owns the shared pieces: the prefix, the audit log table, the default admin check.                                                                                                                                                                                                                                                                  | Two add-ons cannot each own a shared table or agree on a prefix without a third party; Better Auth's `mergeSchema` would silently let the last plugin win.                                                                                                                                                 | [0502](../adr/0502-core-plugin-owns-shared-config.md) |
| D2  | Subject: one typed subject per add-on instance, chosen by the host (`subject: { model, field, onDelete, authorize, display }`), stored in `subjectId` with a real FK. No polymorphic `subjectType` column on entries.                                                                                                                                                         | FK integrity and explicit cascade are what "never in the way" means for the host's data; polymorphism gives up both (Rails, Django). Better Auth's api-key plugin already does exactly this (`referenceId` + config-level `references`).                                                                   | [0503](../adr/0503-typed-subject-per-addon.md)        |
| D3  | Uniqueness: composite unique index `(subjectId, feature)` on early access; `requestKey` is removed. Waitlist keeps `email` unique.                                                                                                                                                                                                                                            | Better Auth 1.7.7 supports table-level `indexes: [{ fields, unique }]` (its own `device-authorization` plugin uses one, as NIW2-304 verified); the "no composite unique" premise behind `requestKey` is stale. One fewer column the host has to understand.                                                | in 0503                                               |
| D4  | Host methods: one `KitContext` for hooks and actions (db, transaction when the host enabled it, resolved subject, actor, event id, logger, audit); `before*` hooks veto by throwing `KitError`; `on*` hooks run after commit, awaited, at most once, never retried; actions get `authorize`, typed public errors, and optional `input` schema. No queue or outbox in the kit. | The missing context is most of the gap; veto is what "triggered from our side" needs for rules such as "only verified emails"; a queue is a product of its own and hosts that have one enqueue inside the hook.                                                                                            | [0504](../adr/0504-host-methods-context-and-veto.md)  |
| D5  | Audit: append-only `ak_audit_log` (one row per transition, hook outcome and action run; no FK to entries; actor snapshot) plus `decidedBy` on entries (plain indexed column, no FK, to stay inside NIW2-304's ADR-0102).                                                                                                                                                      | "Who did what, and did the host's method succeed" is unanswerable today; the panel needs it to show hook and action failures without the host reading logs.                                                                                                                                                | [0505](../adr/0505-append-only-audit-log.md)          |
| D6  | Lifecycle: install through Better Auth's `generate`/`migrate` as today; upgrade through the same plus `doctor`; `admin-kit uninstall <addon>` prints a reviewed drop migration and removes the plugin from the config, never runs SQL.                                                                                                                                        | `auth migrate` never drops; dropping data is the host's decision and should be in their migration history. Covered by ADR 0501.                                                                                                                                                                            | in 0501                                               |
| D7  | Status integrity: `status` stays `text`, validated in the kit and protected by compare-and-set; docs offer an optional `CHECK` snippet. No enum.                                                                                                                                                                                                                              | Better Auth has no enum column type and cannot emit `CHECK`; the kit never writes an out-of-set value. Reversible default: no ADR.                                                                                                                                                                         | none                                                  |

**Open questions for the owner** (recommended answers in "Open questions"; none is decided here):

1. Better Auth only, or does the kit own migrations for raw Drizzle/Prisma hosts? _Recommend: Better Auth only in 0.x._
2. Must one add-on target several subject types at once? _Recommend: no; one subject per instance._
3. Rename stored `userId` to `subjectId` now? _Recommend: yes, in this one breaking release._
4. Retention for decided entries and audit rows? _Recommend: none in the kit; a `prune` CLI command later._
5. Do actions need a parameter form in the panel in 0.x? _Recommend: schema-declared `input` with a generated form, limited to flat primitives, in the host-methods phase._
6. Can hooks veto a transition? _Recommend: yes, `before*` hooks only._

**Out of scope.** Convex/Firebase hosts; a job queue or outbox table; webhooks (HTTP delivery of events);
retention or anonymization automation; row-level security; multi-tenant partitioning beyond what the
subject gives; the UI work beyond what the panel needs to show a subject and an audit timeline; renaming
the public model keys (`waitlistEntry`, `earlyAccess`); anything NIW2-303 (email trust, admin check,
action error text) or NIW2-304 (indexes, Prisma relations, FK defaults) already changes.

---

## Problem

The two add-ons work, but the data model is the one the first spec needed to get a waitlist running,
not the one a host wants to live with:

- The tables are named `waitlistEntry` and `earlyAccess`, sit beside the host's `user` and `account`
  with no visible owner, and the Drizzle generator already disagrees with the playground about the
  spelling (`waitlist_entry` vs `waitlistEntry`, audit "Other data findings").
- Both add-ons hard-code `user`. A host that wants access requests per organization, per account or per
  anything else has only `additionalFields.references`, which cannot be part of uniqueness, is not
  indexed and is not what the panel displays.
- Hooks and actions receive `{ request, logger }`: no database access, no transaction, no resolved
  subject, no acting admin, no way to refuse a transition, no way to report a failure to the panel
  beyond a raw `error.message` (S10). Nothing records who approved what or whether the host's method
  ran.
- Better Auth's `migrate` only adds; nothing in the kit helps a host upgrade or remove the tables.

## Goals (owner's intent)

1. **Its own place, never in the way.** Clearly separated tables, never altering host tables, never
   colliding, installable, upgradable and removable.
2. **Relates to whatever the host wants.** "New tables that relate to the id the user wants: user,
   account, or any table; we just relate them and approve."
3. **Just pass a method.** "If we want to upload a custom script that is triggered from our side, it's
   just passing a method."

### Where this spec argues with the owner's framing

- **"Any table" hides an authorization problem.** When the subject is the signed-in user, the kit
  knows who may request access for it: that user. When the subject is an organization, a project or an
  arbitrary row, the kit cannot know who may act for it. "We just relate them and approve" is true
  for the admin side; the requesting side needs a host-supplied rule. D2 makes `subject.authorize`
  mandatory for any subject that is not `user`, and refuses to start without it.
- **A prefix is not isolation.** The kit's tables still live in the host's schema file and migration
  history; the host's `drizzle-kit push` sees them as its own. Real isolation (a separate schema and a
  separate migration stream) is not reachable through Better Auth's generators today, and would mean
  the kit owns migrations (open question 1). D1 is honest about that: the prefix buys legibility and
  collision safety, not independence.
- **"Just pass a method" is two features, not one.** A method that observes (send the invite after
  approval) and a method that decides (refuse approval unless the domain is allowed) have different
  contracts: the second must run before the write and must be able to fail the request. D4 gives them
  different names (`on*` vs `before*`) and different guarantees instead of one callback that does both.
- **An audit log is not optional once hosts pass methods.** The moment a host's method can fail or
  veto, "why did this not happen" needs an answer the panel can show. D5 is the cost of D4.

## Current state (main, 2026-10-12)

Verified by reading `packages/core`, `packages/waitlist`, `packages/early-access`, `packages/cli`, the
playground and example migrations, and Better Auth 1.7.7's dist:

- Two models: `waitlistEntry { id, email!, source, locale, status, position, userId→user set null, ...extra, createdAt, decidedAt }` and
  `earlyAccess { id, userId→user cascade!, feature, status, note, requestKey!, ...extra, createdAt, decidedAt }`.
  Physical names are the model keys verbatim in the playground and example (`waitlistEntry`,
  `earlyAccess`); the Drizzle generator snake-cases them.
- Compare-and-set transitions; idempotent `join` and `request` through unique keys (`email`,
  `requestKey = userId:feature`).
- `HostAdapter` exposes `store(model)`, `getUser`, `request`, `logger`. No transaction, no join.
- `HookContext = { request, logger }`. Hooks fire after the write, errors are logged and swallowed,
  never retried. Actions are `{ id, label, bulk, handler(entry, ctx) }` with no actor, no input, no
  authorization; `runAction` returns raw `error.message`.
- The CLI's `admin-kit.json` has `tableNames` keyed by model; `doctor` checks tables and columns by
  reading schema files; nothing uninstalls.
- NIW2-304 (in flight) adds per-field `index: true` and table-level `indexes` (both reach every
  generator), ADR-0101 (reference defaults: optional → `set null`, required → `cascade`, required +
  `set null` rejected) and ADR-0102 (at most one FK per host model per kit model, because the Prisma
  generator writes no relation names). NIW2-303 (in flight) adds verified-email linking, a fresh admin
  check and action error handling, recorded as ADR-0001 (email trust: only a verified email links or
  completes an entry, never auto-approve an unverified one), ADR-0002 (status privacy: public
  endpoints do not reveal membership) and [rate limiting](../features/rate-limiting.md) (rate limiting in the kit, per email, never trusting
  forwarded headers alone). This spec builds on all of it and does not restate it; where it bends to
  ADR-0102 (`decidedBy` without FK) it says so, and where a decision here depends on a NIW2-303 ADR it
  names it (D2 `beforeComplete` and the waitlist `link` endpoint on ADR-0001; the `subject` object in
  admin responses only, never in public ones, on ADR-0002; `authorize` running after the rate limit,
  on [rate limiting](../features/rate-limiting.md)).

### What Better Auth 1.7.7 gives us (read from `node_modules`, not from memory)

| Capability                                                            | Where                                                                              | Consequence                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unique`, `index`, `bigint`, `sortable`, `fieldName`, `json` type     | `@better-auth/core/dist/db/type.d.mts` `DBFieldAttributeConfig`, `DBFieldType`     | Per-column indexes and a JSON column for the audit payload are declarable.                                                                                                                                                                                                                                                                                  |
| Table-level `indexes: [{ fields, name?, unique? }]`                   | same file, `DBTableIndex`, `BetterAuthDBSchema.indexes`                            | **Composite unique is supported.** The repo's "Better Auth lacks composite unique" is stale; Better Auth's own `device-authorization` plugin declares a multi-field unique index (verified by NIW2-304). Kysely migration emits them (`get-migration.mjs`); Prisma emits `@@index` (NIW2-304 snapshot). `@@unique([a,b])` still to be confirmed in Phase B. |
| `references.onDelete` default `"cascade"`                             | same file                                                                          | Every reference must state `onDelete` explicitly; the kit never relies on the default.                                                                                                                                                                                                                                                                      |
| `modelName` is the physical table name                                | Drizzle generator `convertToSnakeCase(modelName)`; Prisma `@@map`; Kysely verbatim | An already snake_case `modelName` is reproduced identically by all three. That is the D1 mechanism.                                                                                                                                                                                                                                                         |
| `database.schemaName` (Postgres)                                      | `init-options.d.mts`; Drizzle generator emits `pgSchema(...)`                      | Applies to **every** Better Auth table, host's included. Not usable as a kit-only namespace.                                                                                                                                                                                                                                                                |
| `adapter.transaction(cb)`                                             | `DBAdapter.transaction`; Drizzle adapter: `config.transaction ?? false`            | Transactions exist but are opt-in per host. Host methods receive a transaction only when the host enabled one.                                                                                                                                                                                                                                              |
| `findMany({ join })`                                                  | `JoinOption`/`JoinConfig`, `advanced.database.joins`                               | Subject resolution can use a join when the host enabled joins; otherwise the two-query fallback the early-access `list` already does.                                                                                                                                                                                                                       |
| `databaseHooks.*.before` returns `false` to abort                     | `better-auth/dist/db/with-hooks.mjs`                                               | Precedent for veto-by-return; `organizationHooks.before*` vetoes by throwing. D4 picks throwing, see ADR 0504.                                                                                                                                                                                                                                              |
| `migrate` only for Kysely; adds tables, columns, indexes; never drops | `get-migration.mjs`                                                                | Uninstall and destructive upgrades are the host's migration; the CLI can only print SQL.                                                                                                                                                                                                                                                                    |
| `disableMigrations`, `order` per model                                | `BetterAuthDBSchema`                                                               | `ak_audit_log` can be ordered after the entry tables; a host that manages a table by hand can opt it out of `migrate`.                                                                                                                                                                                                                                      |

## Research: how others model this

Fetched 2026-10-12 unless marked "from memory".

**A record attached to an arbitrary subject**

- **Better Auth api-key plugin** ([reference](https://www.better-auth.com/docs/plugins/api-key/reference),
  [overview](https://www.better-auth.com/docs/plugins/api-key)): `userId` was replaced by `referenceId`;
  the owner kind is a **plugin option** `references: "user" | "organization"`, not a per-row column.
  One table, one configured target, typed per instance. This is the closest precedent to D2.
- **Better Auth organization plugin** ([docs](https://www.better-auth.com/docs/plugins/organization)):
  `member`, `invitation`, `team` each carry real FKs to `organization` and `user`; `organizationHooks`
  offer `before*`/`after*` pairs and "throwing an error in a `before` hook will prevent the operation
  from proceeding". Precedent for D4's veto semantics inside Better Auth's own plugin family.
- **Rails `belongs_to polymorphic`** ([guide](https://guides.rubyonrails.org/association_basics.html)):
  `imageable_type` + `imageable_id`, composite index recommended, type column stores class names that
  must stay in sync with code; the guide does not add a database FK.
- **Django `GenericForeignKey`** ([docs](https://docs.djangoproject.com/en/stable/ref/contrib/contenttypes/)):
  `content_type` FK + `object_id`, "a database index is not automatically created", cannot be used in
  `filter()`, no `on_delete`, deleting the target leaves dangling rows. The documented limitations are
  the argument against polymorphism in D2.
- **LaunchDarkly contexts** ([docs](https://launchdarkly.com/docs/home/observability/contexts)): every
  context has a `kind` (`user`, `organization`, `device`, custom) and a `key`; targeting attaches to any
  kind. **Unleash** ([docs](https://docs.getunleash.io/reference/unleash-context)): `userId`,
  `sessionId` plus a `properties` map for custom fields. Both are evaluation-time contexts with no
  referential integrity, which fits a flag engine and not a table of approvals.
- **WorkOS waitlist** ([reference](https://workos.com/docs/reference/authkit/waitlist.md)):
  `waitlist_entry { id, email, state: pending|approved|denied, approved_at, additional_fields, waitlist_id }`;
  email unique and normalized; approve "persists even if invitation steps fail", so callers must not
  retry the approval; `additional_fields` are "treated as untrusted input". No subject other than
  email. Clerk's waitlist page ([docs](https://clerk.com/docs/guides/secure/waitlist)) documents the UI
  only; from memory, Clerk's entry is also email-keyed with a status.
- **PostHog** feature flags (from memory): flags target `distinct_id` plus person/group properties;
  "groups" are a configured kind with a key, again a config-level kind rather than a per-row FK.

**Where a library's tables live**

- **PostgreSQL schemas** ([docs](https://www.postgresql.org/docs/current/ddl-schemas.html)): "third-party
  applications can be put into separate schemas so they do not collide with the names of other
  objects". The right tool when the library controls its own DDL.
- **Supabase extensions** ([docs](https://supabase.com/docs/guides/database/extensions)): extensions
  install into a dedicated `extensions` schema; "to avoid namespace pollution, we do not recommend
  creating other entities in the `extensions` schema"; a per-extension schema when access must be
  restricted.
- **Owner's rule** (`general-knowledge/api/centralized-auth-service.md`, "Prefix your tables"):
  `pgTableCreator((name) => \`${PREFIX}_${name}\`)`, `tablesFilter: [\`${PREFIX}_*\`]`, and "decide the
  prefix before the first push; changing it later is a migration".
- **Prisma/Drizzle plugin ecosystems** (from memory): neither ORM has a plugin schema mechanism; libraries
  that ship tables (Better Auth, Lucia's adapters, Payload CMS's Drizzle adapter) either generate code
  into the host's schema file or own a separate migration folder. Better Auth chose the former, which
  is why the kit's tables end up in the host's schema file regardless of D1.

**Host-provided code triggered by a library**

- **Transactional outbox** ([microservices.io](https://microservices.io/patterns/data/transactional-outbox.html)):
  write the message in the same transaction, a relay publishes; at-least-once, so consumers must be
  idempotent; "it's easy for developers to forget to write the message". The kit would need to own a
  relay to offer it: out of scope, reopen condition in ADR 0504.
- **Stripe webhooks** ([docs](https://docs.stripe.com/webhooks)): retries for up to three days,
  duplicates possible, "track event IDs to identify duplicate deliveries", ordering not guaranteed,
  "return a 2xx quickly" and process asynchronously. The kit's hooks are in-process, so retries and
  async are the host's; what carries over is a **stable event id** per hook invocation (D4) and the
  guidance to make side effects idempotent.
- **Better Auth database hooks** (`with-hooks.mjs`): `before` returns `false` to skip the write, `after`
  runs post-commit when transactions are on. In-process, no retries: the same shape D4 keeps.
- **Audit tables in auth kits** (from memory): Better Auth has no audit table; Auth0 and Clerk expose
  log streams; Supabase ships `auth.audit_log_entries` (append-only, JSON payload, no FK to users). The
  Supabase shape is the model for D5.

## Decisions in detail

Each decision lists options, the recommendation, why, the strongest argument against, and where the
reasoning lives. The owner approves; nothing here is final.

### D1: Namespace

**Options.**

1. Status quo: model keys as physical names (`waitlistEntry`), hosts rename through `schema`.
2. Fixed `ak_` prefix, snake_case, not configurable.
3. **Configurable `tablePrefix` (default `ak_`), physical names explicit snake_case, set as `modelName`.**
4. Kit tables in a dedicated Postgres schema (`admin_kit.waitlist_entry`).

**Recommendation: 3**, with 4 documented as "move all auth tables with `database.schemaName`" rather
than a kit feature.

**Why.** A prefix is the only namespace every Better Auth generator reproduces: Drizzle snake-cases
`modelName`, Prisma writes it into `@@map`, Kysely uses it verbatim, so an already-snake_case
`modelName` is identical everywhere and the generator/playground disagreement disappears. A configurable
prefix lets a host with a `tablesFilter` convention keep it. Postgres schema isolation would be better
engineering, but `schemaName` applies to all Better Auth tables, and a kit-only schema needs the kit to
own its DDL (open question 1).

**Strongest argument against.** The prefix is cosmetic: the host's schema file still declares the
tables, `drizzle-kit push` still owns them, and nothing stops a host from editing them. True; D1 does not
claim isolation, only legibility, collision safety and a predictable name to grep for. The honest
isolation path is recorded as ADR 0501's reopen condition.

**Physical names.** `ak_waitlist_entry`, `ak_early_access`, `ak_audit_log`. Model keys (`waitlistEntry`,
`earlyAccess`, `auditLog`) do not change, so existing `schema: { waitlistEntry: ... }` options keep
working, and a host `modelName` override still wins over the prefix. Cost accepted: the Drizzle
generator names the exported variable after `modelName`, so hosts see `export const ak_waitlist_entry`
and Prisma sees a model `Ak_waitlist_entry` unless they rename (to be confirmed when the first snapshot
is generated; if the variable naming is unacceptable the fallback is `modelName: 'akWaitlistEntry'`
with `@@map`, at the cost of Kysely spelling it camelCase).

**Where the prefix lives.** In the core plugin (D1b), read by the add-ons at `init`. See ADR 0502.

### D1b: A core plugin owns the shared pieces

**Options.**

1. Per-add-on options only (`waitlist({ tablePrefix })`, `earlyAccess({ tablePrefix })`), audit table
   contributed by both add-ons and merged by Better Auth.
2. **A core plugin `adminKit({ tablePrefix, audit, isAdmin, adminRoles })` installed once; add-ons
   require it and read shared config from the auth context at `init`.**
3. A shared config object passed to each add-on (`const kit = adminKit(...); waitlist({ kit })`).

**Recommendation: 2.**

**Why.** Shared tables need one owner. If both add-ons declared `auditLog`, Better Auth's `mergeSchema`
would merge fields and let the last `modelName` win silently; a prefix typo in one add-on would split
the audit log in two tables. Option 3 works but puts the same object in three places and gives Better
Auth nothing to validate. A core plugin is also where the default admin check (NIW2-303) and future
shared endpoints (`/admin-kit/audit`) belong. The CLI's `init` already exists to add it.

**Strongest argument against.** One more plugin to install and one more thing to forget; a host adding
`waitlist()` alone gets a construction-time error. Accepted: the error message names the fix, and
`admin-kit add` wires it.

### D2: Subject reference model

**Options.**

1. Keep `userId` plus `additionalFields.references` as the escape hatch.
2. Polymorphic: `subjectType` + `subjectId`, no FK, composite index (Rails, Django).
3. **Typed subject per add-on instance: `subject: { model, field, onDelete, authorize, display }`,
   stored in `subjectId` with a real FK to the configured model; `user` by default.**
4. Both: typed FK by default, polymorphic as an explicit opt-in.

**Recommendation: 3 now; 4 only if open question 2 is answered "yes".**

**Why.** The owner's first goal, "never in the way", is about the host's data as much as the host's
names: an FK with an explicit `onDelete` is how the kit promises never to leave rows pointing at a
deleted organization, and how a host's `DELETE FROM user` keeps working. Polymorphism gives that up,
cannot be joined by the ORM, and needs the kit to resolve the subject by hand for every kind. Better
Auth's own api-key plugin made the same call (`referenceId` + config-level `references`).

**Strongest argument against.** One subject per instance forces a host that wants early access for
users _and_ organizations to run two instances, and two instances of the same plugin collide on plugin
id and endpoint paths (`/early-access/request`) unless the kit adds an `instanceId` that prefixes both.
This is real, and it is why open question 2 stays open. The recommendation accepts the limitation for
0.x because no host has asked, and records the opt-in polymorphic design (option 4) as the reopen path
in ADR 0503 so it is not reinvented.

**How a host points an add-on at a table.**

```ts
earlyAccess({
  features: ['cloud-beta'],
  subject: {
    model: 'organization', // any Better Auth schema key: core model, plugin model, or a model the host declared
    field: 'id', // default
    onDelete: 'cascade', // optional; defaults per NIW2-304 ADR-0101; the kit never relies on Better Auth's implicit default
    authorize: async ({ user, subjectId, db }) => isMember(db, user.id, subjectId), // mandatory when model !== 'user'
    display: { fields: ['name', 'slug'], label: (row) => String(row.name) }, // what the panel shows
  },
})
```

- `model` must exist in the merged Better Auth schema at `init`; otherwise a construction-time error
  names the missing model. A host table that Better Auth does not know about has to be declared to it
  (a one-model plugin or the `user.additionalFields`-style declaration); the kit cannot FK to a table
  Better Auth cannot name in a migration.
- `authorize` answers "may this signed-in user act for subject X". For `user` the kit supplies it
  (`subjectId === user.id`) and ignores any `subjectId` in the request body, exactly as today. For any
  other model the host must supply it; the kit refuses to start otherwise.
- **Waitlist** has an optional subject (anonymous join by email). Email-based auto-linking at sign-up
  only makes sense when `model === 'user'`, and it keeps NIW2-303's ADR-0001 rule: only a **verified**
  email links or completes an entry; `beforeComplete` runs after that check, never instead of it. For
  another model the host links through an admin endpoint `POST /waitlist/link { id, subjectId }` or in
  `onJoin`. The spec says so instead of pretending the waitlist is subject-agnostic. The resolved
  `subject` object appears in admin responses only; public `join`/`status` responses stay as ADR-0002
  (status privacy) defines them.
- **Early access** has a required subject; `request` takes `subjectId` from the body only when
  `model !== 'user'`, and runs `authorize` before any read or write, after the endpoint's rate limit
  (NIW2-303, [rate limiting](../features/rate-limiting.md)), so a failing `authorize` cannot be used to probe subjects faster than the limit
  allows. A refused `authorize` answers 403 without saying whether the subject exists.

**Cascade semantics.** `onDelete` may be given per add-on; when omitted, NIW2-304's ADR-0101 defaults
apply and happen to be what each add-on wants: `set null` for the waitlist (optional subject; the entry
outlives the person, it is about the email), `cascade` for early access (required subject; a request
without its subject means nothing). ADR-0101's rejection of a required column with `set null` applies
unchanged. ADR-0102 also applies: an `additionalFields.references` to the same model as `subject.model`
is refused at construction (`assertDistinctReferences` now counts the subject model as taken).

**How the panel resolves and displays a subject.** The `list` endpoints return a `subject` object
beside `subjectId`: `{ model, id, label, secondary?, missing: boolean }`. The service batch-loads the
configured `display.fields` by `field in ids` (the pattern early-access `list` already uses for users),
or through `findMany({ join })` when the host enabled joins. For `user` the default is
`label = name || email`, `secondary = email`. A deleted subject with `set null` shows "no subject";
with `restrict`, deletion fails in the host's own code, as it should.

### D3: Uniqueness

**Options.** `requestKey` string (today) / composite unique index / both.

**Recommendation: composite unique `(subjectId, feature)` declared as
`indexes: [{ fields: ['subjectId', 'feature'], unique: true }]`; `requestKey` removed.** Waitlist keeps
`email` unique and `position` informational (S8 is NIW2-303/304's problem, not this spec's).

**Why.** Better Auth 1.7.7's `DBTableIndex.unique` exists and the Kysely migration emits it; the
idempotent-insert logic (`create`, catch the unique violation, re-read) does not change. A derived
`requestKey` is a second source of truth the host sees in their schema and has to keep consistent if
they ever write rows themselves.

**Strongest argument against.** If the Prisma generator does not emit `@@unique([subjectId, feature])`
for table indexes, Prisma hosts would get a non-unique `@@index` and idempotency would silently rely
on the application. Mitigation: Phase B starts with a snapshot test for all three generators; if any
generator cannot emit the composite unique, `requestKey` stays as a hidden column (`returned: false`)
and the spec is amended.

### D4: Host methods

**Options.**

1. Hooks as today (`on*` after commit, `{ request, logger }`).
2. **Hooks plus a typed context, `before*` veto hooks, action authorization, typed public errors,
   optional action input.**
3. Option 2 plus an `ak_job` outbox table and a relay.

**Recommendation: 2.** Option 3 is ADR 0504's reopen condition.

**Why.** The audit found the gap is context, not delivery: hosts cannot read or write related rows,
cannot know who acted, cannot refuse a transition, cannot tell the panel why something failed. All of
that is a richer in-process contract. Retries, queues and async delivery are a different product
(Stripe needed three days of retries and a dashboard), and a host that has a queue enqueues in the
hook in one line.

**Strongest argument against.** An awaited hook that sends email makes bulk approve slow and ties the
transition's HTTP response to a third-party API; a detached or queued model would be more robust. The
spec answers with three things: `on*` hooks never block or undo the transition (it is committed), bulk
operations run hooks after the whole batch with a bounded concurrency (NIW2-303 S9 lowers the cap), and
every hook invocation carries a stable `event.id` so a host that defers to a queue has an idempotency
key. The kit still does not retry: at-most-once in-process, recorded in the audit log.

**The contract.**

- `before<Transition>(input, ctx)`: runs before the compare-and-set write, inside the host's
  transaction when one is enabled. Veto by throwing `KitError('FORBIDDEN' | 'BAD_REQUEST', code,
publicMessage)`; any other throw is a 500 and is logged, and the transition does not happen. May return
  `{ patch: Partial<Entry> }` to add fields (a note, a plan) to the write. Runs for admin and system
  transitions (`complete` on sign-up has `beforeComplete` too). A veto writes an audit row with
  `outcome: 'vetoed'`.
- `on<Transition>(payload, ctx)`: runs after the write committed (after the transaction when one is
  enabled), awaited, at most once per transition, never retried. A throw is logged and recorded in the
  audit row (`outcome: 'hook_failed'`, `error`), and the response still succeeds; the panel shows the
  failure on the entry's timeline.
- `actions[]`: `{ id, label, bulk?, authorize?, input?, handler }`. `authorize({ actor, entry })` runs
  per entry before the handler and hides the button when it returns false for the current selection
  (the panel asks `/<addon>/config` with the selection, or receives `allowed: false` per row).
  `handler(ctx)` returns `void | { message?: string }`; a thrown `ActionError(publicMessage)` is shown
  verbatim, any other error is logged, shown as "Action failed" and recorded (aligns with NIW2-303 S10).
  `input` is an optional Standard Schema (zod works); when present the panel renders a form (open
  question 5) and the server validates before calling the handler. Each run writes an audit row.
- **Idempotency and retries.** `ctx.event.id` is the audit row id for this invocation; hosts dedupe on
  it. The kit never re-runs a hook; a "retry" button in the panel is a non-goal (it would need the
  outbox).
- **Async / background.** Not provided. Documented pattern: `onApprove: ({ entry, event }) =>
queue.enqueue('send-invite', { entryId: entry.id, eventId: event.id })`.
- **Per-action authorization.** `authorize` above, plus the global admin check (NIW2-303). An action
  that must only run for some admins is the host's rule, written once in the action.
- **Timeouts.** None enforced. A hook that hangs hangs the request, as any awaited host code would;
  this is stated in the docs rather than hidden behind a timer that would leave the side effect
  half-done.

### D5: Audit log

**Options.** None / columns on the entry (`decidedBy`, `lastError`) / **append-only `ak_audit_log`
plus `decidedBy`** / audit via host hooks only.

**Recommendation: append-only table plus `decidedBy`.**

**Why.** Columns on the entry hold the last event only; D4 produces several events per entry (veto,
approve, hook failure, action runs). A table the panel can list per entry is the only shape that shows
"approved by Ada at 10:02, invite hook failed: SMTP timeout, re-sent by Bo at 10:15". Hooks-only would
make the kit's own behaviour invisible to hosts who did not write a hook.

**Strongest argument against.** A table that grows forever in the host's database, with JSON payloads,
is the kind of thing hosts resent discovering. Mitigations: `adminKit({ audit: false })` disables the
table entirely (the schema is not contributed, the panel hides the timeline); payloads are bounded
(input only, no entry snapshots, 4 KB cap); retention is open question 4.

**Shape.** See "Target schema". No FK from `ak_audit_log` to the entry tables: an audit row must
survive the entry's deletion and the add-on's uninstall. No FK to `user` for the actor either: the
row stores `actorId` and an `actorEmail` snapshot, so a deleted admin's actions remain attributed.
`decidedBy` on the entry tables is a **plain indexed string column, not an FK**. The first draft made
it an FK to `user` with `set null`; that would put two FKs to `user` on one kit model whenever
`subject.model === 'user'`, which NIW2-304's ADR-0102 forbids because the Prisma generator writes no
relation names and emits an invalid schema. The panel resolves `decidedBy` the same batched way it
resolves subjects, and a deleted admin shows as "former admin" with the audit row's `actorEmail`.

### D6: Install, upgrade, uninstall and the CLI's role

- **Install.** Unchanged: `admin-kit add <addon>` adds the plugin (and `adminKit()` if missing),
  runs the Better Auth CLI `generate` for Drizzle/Prisma or `migrate` for Kysely, mounts the route.
- **Upgrade.** The kit's schema is versioned by the package version; `doctor` compares the declared
  columns and indexes of the installed kit version with the host's schema files (today's check
  extended with indexes), and prints "run `auth generate` and your ORM's migrate" when they differ.
  `admin-kit schema [--addon] [--format drizzle|prisma|sql]` prints the schema the installed version
  expects, so a reviewer can diff it against the host's file without running anything.
- **Uninstall.** `admin-kit uninstall <addon>` removes the plugin call (AST edit, same mechanism as
  `add`), removes the add-on from `admin-kit.json`, and prints a drop migration (`DROP TABLE
ak_early_access; DELETE FROM ak_audit_log WHERE addon = 'early-access';`) as a file the host
  reviews and runs through their own tooling. The CLI never executes SQL. `admin-kit uninstall`
  without an add-on also removes `adminKit()` and prints the `ak_audit_log` drop, only when no add-on
  remains.
- **`tablesFilter` hazard.** The owner's rule applies in reverse: hosts that scope `drizzle-kit push`
  to their own prefix must add `ak_*` or the kit's tables are offered for dropping. `doctor` warns
  when a `tablesFilter` is present and does not match the prefix.
- **No `ak_meta` version table.** Rejected: Better Auth's `validateSchema` at init already reports
  missing tables and columns, and `doctor` can read the installed package version; a version row
  would be a second thing to migrate.

### D7: Status integrity

`status` stays a `text` column with `defaultValue: 'pending'`. The kit validates with zod and only
writes through compare-and-set transitions, so it never writes an out-of-set value. Better Auth cannot
emit a `CHECK` or an enum, so docs offer a snippet (`ALTER TABLE ak_waitlist_entry ADD CONSTRAINT ...
CHECK (status IN (...))`) for hosts who want the database to enforce it. No ADR: reversible, and no
code keys off it.

## Open questions (recommended answers; the owner decides)

1. **Better Auth only, or kit-owned migrations for raw Drizzle/Prisma hosts?** _Recommend: Better Auth
   only through 0.x._ Owning migrations means a migration runner per ORM, a version table, and a
   second source of truth beside `auth generate`; it is the price of real isolation (Postgres schema)
   and nobody has asked for it yet. Reopen when a host without Better Auth wants the kit, or when a host
   asks for a dedicated schema.
2. **Several subject types per add-on?** _Recommend: no for 0.x._ The documented workaround (two
   instances) needs an `instanceId` that prefixes plugin id and endpoint paths; that is a small, honest
   feature to add when asked. The opt-in polymorphic column is designed in ADR 0503 and not built.
3. **Rename stored `userId` to `subjectId` now?** _Recommend: yes._ Only the playground and the example
   exist; the rename rides the same breaking release as the prefix, so hosts migrate once. API and hook
   payloads keep `userId` as a read-only alias for one minor when `subject.model === 'user'`.
4. **Retention for decided entries and audit rows?** _Recommend: none in the kit for 0.x._ Document
   the two `DELETE` statements; add `admin-kit prune --older-than` as a printed migration when a host
   asks. Automatic deletion inside an auth request is the wrong place to run it.
5. **Action parameter forms in 0.x?** _Recommend: yes, minimal._ `input` as a Standard Schema limited
   to flat objects of string/number/boolean/enum/date; the panel renders one field per key, as it already
   renders `additionalFields`. Nested objects, files and arrays are refused at construction time. If the
   owner says no, `input` is dropped from Phase C and actions stay parameterless.
6. **Can hooks veto?** _Recommend: yes, `before*` only._ `on*` hooks never veto: the write is
   committed when they run, and a veto there would be a rollback the kit cannot guarantee without a
   transaction (which hosts opt into). Precedent: Better Auth's own `databaseHooks` and
   `organizationHooks`.

## Public API sketch

Types only; names are proposals. `Ctx` is the host adapter's context (`BetterAuthCtx` today).

```ts
// @admin-kit/core
export type SubjectConfig<Row = Record<string, unknown>> = {
  /** A Better Auth schema key: 'user', 'organization', or a model the host declared. Default 'user'. */
  model: string
  /** Referenced column. Default 'id'. */
  field?: string
  /** Defaults per NIW2-304 ADR-0101 (optional → 'set null', required → 'cascade'); never Better Auth's implicit default. */
  onDelete?: 'cascade' | 'set null' | 'restrict'
  /** May this signed-in user act for `subjectId`? Supplied by the kit for 'user'; mandatory otherwise. */
  authorize?: (input: { user: HostUser; subjectId: string; db: KitDb }) => boolean | Promise<boolean>
  display?: {
    /** Columns to load for the panel. Default for 'user': ['email', 'name']. */
    fields?: readonly string[]
    label?: (row: Row) => string
    secondary?: (row: Row) => string | null
  }
}

export type SubjectRef = { model: string; id: string }
export type ResolvedSubject<Row = Record<string, unknown>> = SubjectRef & {
  row: Row | null
  label: string
  secondary: string | null
  /** True when the row no longer exists (set null / restrict did not apply, or the host deleted it by hand). */
  missing: boolean
}

/** Database access for host methods: the kit's stores plus the raw Better Auth adapter. */
export type KitDb = {
  store<Row>(model: string): RecordStore<Row>
  /** Better Auth's adapter, or the transaction adapter when the host enabled `database.transaction`. */
  adapter: DBAdapter | DBTransactionAdapter
  inTransaction: boolean
}

export type KitEvent = {
  /** The audit row id for this invocation. Stable across the before/on pair; use it as an idempotency key. */
  id: string
  type: string // 'waitlist.approve', 'early-access.action.send-reminder', ...
  at: Date
}

export type KitContext<Entry, Subject = Record<string, unknown>> = {
  entry: Entry
  subject: ResolvedSubject<Subject> | null
  /** The admin making the request; null for system transitions (sign-up completion, auto-approve). */
  actor: HostUser | null
  transition: { name: string; from: EntryStatus; to: EntryStatus } | null
  event: KitEvent
  db: KitDb
  request: Request | null
  logger: Logger
  /** Appends a note to this event's audit row (bounded, 4 KB). */
  audit(note: string, data?: Record<string, unknown>): void
}

/** Runs before the write. Throw `KitError` to veto; return a patch to add fields to the write. */
export type BeforeHook<Entry, Subject, Input> = (
  input: Input,
  ctx: KitContext<Entry, Subject>,
) => void | { patch?: Partial<Entry> } | Promise<void | { patch?: Partial<Entry> }>

/** Runs after commit, awaited, at most once, never retried. A throw is logged and audited. */
export type AfterHook<Entry, Subject, Payload> = (
  payload: Payload,
  ctx: KitContext<Entry, Subject>,
) => void | Promise<void>

export class ActionError extends Error {
  constructor(
    readonly publicMessage: string,
    options?: ErrorOptions,
  )
}

export type AdminAction<Entry, Subject = Record<string, unknown>, Input = undefined> = {
  id: string
  label: string
  bulk?: boolean
  /** Hides the button and refuses the call when false. */
  authorize?: (input: { actor: HostUser; entry: Entry }) => boolean | Promise<boolean>
  /** OPEN QUESTION 5. Flat object of primitives; the panel renders a form from it. */
  input?: StandardSchemaV1<Input>
  handler: (ctx: KitContext<Entry, Subject> & { input: Input }) => void | { message?: string } | Promise<void | { message?: string }>
}

// @admin-kit/core: the core plugin
export type AdminKitOptions = {
  /** Default 'ak_'. Physical names are `${tablePrefix}${snake(modelKey)}`. '' disables the prefix. */
  tablePrefix?: string
  /** `false` contributes no audit table and hides the timeline. OPEN QUESTION 4 for retention. */
  audit?: false | { maxPayloadBytes?: number }
  /** Shared admin check; NIW2-303 defines its semantics. Add-ons may still override. */
  isAdmin?: AdminCheck<unknown>
  adminRoles?: string[]
}
export declare function adminKit(options?: AdminKitOptions): BetterAuthPlugin

// @admin-kit/waitlist
export type WaitlistHooks<Entry, Subject> = {
  beforeJoin?: BeforeHook<Entry, Subject, { email: string; fields: Record<string, unknown> }>
  onJoin?: AfterHook<Entry, Subject, { entry: Entry }>
  beforeApprove?: BeforeHook<Entry, Subject, { entry: Entry }>
  onApprove?: AfterHook<Entry, Subject, { entry: Entry }>
  beforeReject?: BeforeHook<Entry, Subject, { entry: Entry }>
  onReject?: AfterHook<Entry, Subject, { entry: Entry }>
  beforeComplete?: BeforeHook<Entry, Subject, { entry: Entry; user: HostUser }>
  onComplete?: AfterHook<Entry, Subject, { entry: Entry; user: HostUser }>
}
export type WaitlistOptions<F extends AdditionalFields = {}> = {
  /** Default `{ model: 'user', onDelete: 'set null' }`. Auto-link at sign-up only applies to 'user'. */
  subject?: SubjectConfig
  schema?: { waitlistEntry?: { modelName?: string; fields?: Partial<Record<string, string>> } }
  additionalFields?: F
  hooks?: WaitlistHooks<WaitlistEntry<F>, unknown>
  actions?: AdminAction<WaitlistEntry<F>>[]
  // honeypotField, rateLimit, isAdmin, adminRoles: unchanged
}

// @admin-kit/early-access
export type EarlyAccessOptions<Features extends readonly string[], F extends AdditionalFields = {}> = {
  features: Features
  /** Default `{ model: 'user', onDelete: 'cascade' }`. `authorize` is mandatory for any other model. */
  subject?: SubjectConfig
  autoApprove?: AutoApprove<Features[number]>
  hooks?: {
    beforeRequest?: BeforeHook<...>; onRequest?: AfterHook<...>
    beforeApprove?: ...; onApprove?: ...; beforeReject?: ...; onReject?: ...
    beforeRevoke?: ...; onRevoke?: ...; beforeGrant?: ...; onGrant?: ...
  }
  actions?: AdminAction<EarlyAccessEntry<F, Features[number]>>[]
  // schema, additionalFields, isAdmin, adminRoles: unchanged
}
```

Entry shapes after the change (logical names; physical names are snake_case under the prefix):

```ts
type WaitlistEntryBase = {
  id: string
  email: string
  source: string | null
  locale: string | null
  status: 'pending' | 'approved' | 'rejected' | 'completed'
  position: number
  subjectId: string | null
  /** Alias of `subjectId` for one minor when subject.model === 'user'. Read-only, not stored. */
  userId?: string | null
  decidedAt: Date | null
  /** The admin's user id, or null for system transitions. Plain column, no FK (ADR-0102). */
  decidedBy: string | null
  createdAt: Date
}
type EarlyAccessEntryBase<Feature extends string> = {
  id: string
  subjectId: string
  userId?: string // alias, same rule
  feature: Feature
  status: 'pending' | 'approved' | 'rejected' | 'revoked'
  note: string | null
  decidedAt: Date | null
  decidedBy: string | null
  createdAt: Date
  // requestKey removed
}
```

## Target schema (ER description)

All names below are physical, with the default prefix. Logical model keys in brackets. `→` is a
foreign key with its `onDelete`.

**`ak_waitlist_entry` [`waitlistEntry`]**
`id` PK · `email` text NOT NULL UNIQUE · `source` text, idx · `locale` text, idx · `status` text NOT
NULL default 'pending' · `position` int NOT NULL, idx · `subject_id` text NULL → `<subject.model>.<field>`
(`set null` default), idx · `decided_at` timestamp NULL, idx · `decided_by` text NULL, idx, **no FK**
(ADR-0102) · `created_at` timestamp NOT NULL, idx · `...additionalFields` · composite idx `(status, position)`
(from NIW2-304).

**`ak_early_access` [`earlyAccess`]**
`id` PK · `subject_id` text NOT NULL → `<subject.model>.<field>` (`cascade` default), idx · `feature`
text NOT NULL · `status` text NOT NULL default 'pending' · `note` text NULL · `decided_at`, `decided_by`
as above · `created_at` NOT NULL, idx · `...additionalFields` · **UNIQUE `(subject_id, feature)`** ·
composite idx `(feature, status)`, `(status, created_at)`.

**`ak_audit_log` [`auditLog`]**, contributed by `adminKit()` unless `audit: false`
`id` PK · `addon` text NOT NULL ('waitlist' | 'early-access') · `entry_id` text NOT NULL, **no FK** ·
`subject_model` text NULL · `subject_id` text NULL, idx · `event` text NOT NULL ('approve',
'hook:onApprove', 'action:send-reminder', 'veto:beforeApprove', ...) · `from_status` text NULL ·
`to_status` text NULL · `actor_id` text NULL, **no FK** · `actor_email` text NULL (snapshot) · `input`
json NULL (bounded) · `outcome` text NOT NULL ('ok' | 'vetoed' | 'hook_failed' | 'action_failed') ·
`error` text NULL (message only, never a stack) · `request_id` text NULL · `created_at` timestamp NOT
NULL, idx · composite idx `(addon, entry_id, created_at)`. `order` set after the entry tables so
generators emit it last.

**Relations the kit never creates.** Nothing points from a host table to a kit table; the kit never
adds a column to `user`, `account`, `session` or `verification` (Better Auth's `admin` plugin does,
the kit does not). Hosts who want a back-relation declare it in their own ORM schema.

## How it fits Better Auth's generators

- Each add-on contributes its model through `plugin.schema` with `modelName` already prefixed and
  snake_cased, `fields` with explicit `index`/`unique`/`references.onDelete`, and `indexes` for the
  composite constraints. `adminKit()` contributes `auditLog` the same way, with `order: 100`.
- The host's `schema` option is merged by `mergeSchema` after the kit's defaults, so a host rename
  still wins (`schema: { waitlistEntry: { modelName: 'signups' } }` ignores the prefix on purpose).
- `auth generate` (Drizzle, Prisma) and `auth migrate` (Kysely) then produce the tables, FKs, indexes
  and composite uniques from the same declaration. Snapshot tests per generator and dialect lock the
  output (NIW2-304 adds sqlite/mysql variants; this spec adds the Prisma composite-unique case).
- `database.schemaName` keeps working: if a host puts all auth tables in a Postgres schema, the kit's
  tables follow, prefixed. The prefix is redundant there and harmless.
- Subject resolution uses `findMany({ join })` when `advanced.database.joins` is on, else the batched
  `in` query. The FK target must be a Better Auth-known model, which is what makes the generators emit
  it.

## Migration and compatibility plan

**Versions.** One breaking 0.x release (`feat!:` with a `BREAKING CHANGE` footer, release-please bumps
the minor) carries: prefix, snake_case names, `subjectId`, `decidedBy`, composite unique,
`ak_audit_log`, the core plugin, the new hook names. Everything that can land before it without a
schema change (indexes, FK defaults: NIW2-304; email trust, admin check, action errors: NIW2-303) lands
first.

**Aliases for one minor.** `userId` is returned beside `subjectId` in API responses and hook payloads
when `subject.model === 'user'`; `hooks.onApprove` keeps working beside `before*`; `schema.<model>.fields.userId`
is accepted as a rename of `subjectId` with a deprecation warning at construction. Removed in the
following minor.

**Playground (Drizzle, SQLite).** A hand-written `0004_namespace_and_subject.sql`:
`ALTER TABLE waitlistEntry RENAME TO ak_waitlist_entry; ALTER TABLE ak_waitlist_entry RENAME COLUMN
user_id TO subject_id; ALTER TABLE ak_waitlist_entry ADD COLUMN decided_by text; CREATE INDEX ... ON
ak_waitlist_entry (decided_by);` and the same for `earlyAccess`, plus `DROP INDEX earlyAccess_request_key_unique;
ALTER TABLE ak_early_access DROP COLUMN request_key; CREATE UNIQUE INDEX ... ON ak_early_access
(subject_id, feature);` and `CREATE TABLE ak_audit_log (...)`. `src/db/schema.ts` is regenerated by
`auth generate` and diffed against the hand-written SQL in a test. SQLite supports `RENAME COLUMN`
and `DROP COLUMN` from 3.25 / 3.35; the playground's `node:sqlite` is newer.

**Example (`examples/tanstack-start`, Drizzle, SQLite).** Same migration shape, generated by the real
CLI (NIW2-307 wires it): `admin-kit doctor` must flag the stale names before, and pass after.

**Hosts in the wild.** None besides the playground and the example (private package, 0.x). The
release notes still carry the rename table and the SQL template per dialect, because the next host
is the owner's own apps.

**Compatibility tests.** An "upgrade" test boots a Better Auth instance on the _old_ schema (from the
0003 snapshot), applies the migration, and runs the add-on test suites against it; a second test
asserts the generated schema for a host with a custom `modelName` is byte-identical before and after
(renames are the host's and must not move).

## Testing: failures this change must survive

Each line becomes one owner test later (test-audit convention); the spec lists the failure, not the
test.

Namespace and generators

1. A host whose own table is named `waitlist_entry` installs the kit: no collision, both exist.
2. `tablePrefix: ''` restores unprefixed names; `tablePrefix: 'kit_'` prefixes every kit table,
   including `kit_audit_log`.
3. Drizzle pg, Drizzle sqlite, Drizzle mysql, Prisma postgresql, Prisma sqlite, Kysely SQL: the
   generated table names, FKs, indexes and the composite unique match snapshots; the Prisma composite
   unique is a real `@@unique`.
4. The playground's hand-written migration and `auth generate`'s output describe the same schema
   (diff test).
5. Two add-ons installed without `adminKit()`: construction fails with a message that names the fix.
6. Two add-ons with a host `modelName` override on one: the override wins and the other keeps the
   prefix.

Subject

7. `subject.model` names a model Better Auth does not know: construction fails naming the model.
8. `subject.model: 'organization'` without `authorize`: construction fails.
9. Early access with an organization subject: a member can request for their org, a non-member gets
   403, and `subjectId` in the body is ignored when the model is `user`.
10. Deleting the subject row: `cascade` removes early-access rows; `set null` keeps a waitlist entry
    with `subjectId = null` and the panel shows "no subject"; `restrict` makes the host's delete fail.
11. `list` resolves subjects in one batched query (or one join) per page, never N+1; a deleted subject
    appears as `missing: true` instead of failing the page.
12. Waitlist auto-link at sign-up still completes an approved entry only for a **verified** email
    (NIW2-303 S1) and only when `subject.model === 'user'`.
13. Two concurrent `request` calls for the same `(subjectId, feature)` yield one row and one
    `onRequest`, through the composite unique.

Host methods

14. `beforeApprove` throws `KitError('FORBIDDEN', ...)`: the entry stays pending, the admin sees the
    message, an audit row has `outcome: 'vetoed'`, `onApprove` never ran.
15. `beforeApprove` throws a plain `Error`: 500, entry unchanged, logged, audited as `vetoed` with a
    generic error text.
16. `beforeJoin` returns `{ patch: { plan: 'pro' } }`: the stored row has `plan = 'pro'`.
17. `onApprove` throws: the entry is approved, the response is 200, the audit row says
    `hook_failed` with the message, and the panel timeline shows it.
18. The same transition attempted by two admins at once: one `before*`, one write, one `on*`, one
    audit row with `outcome: 'ok'` and one with `outcome` reflecting the conflict (or a 409 and no
    row; the spec accepts either, the test fixes one).
19. With `database.transaction: true`, a `before*` veto rolls back any rows the hook wrote through
    `ctx.db`; without it, the docs' warning holds and the test asserts the rows remain (so the
    behaviour is explicit, not accidental).
20. An action with `authorize` returning false: the button is absent for that admin, and a direct
    call returns 403 with no audit `ok` row.
21. An action throwing `ActionError('Mailer down')` shows "Mailer down"; one throwing `new
Error(secret)` shows "Action failed" and never leaks `secret` to the response.
22. An action with `input` receives validated input; invalid input is a 400 before the handler runs.
23. `ctx.event.id` is identical in `beforeApprove` and `onApprove` for one transition and different
    across transitions.
24. Bulk approve of 200 entries runs 200 `on*` hooks with bounded concurrency and one audit row each;
    a failure in entry 57's hook does not stop entries 58 to 200.

Audit

25. `audit: false`: no `auditLog` in the generated schema, no writes attempted, timeline hidden.
26. Deleting an entry (by the host) leaves its audit rows readable; deleting the acting admin leaves
    `actorEmail` on the rows and `decidedBy` on the entry (no FK, so the host's delete succeeds).
27. The generated Prisma schema for `subject.model: 'user'` has exactly one relation to `User` per
    kit model (ADR-0102 holds with `decidedBy` present).
28. An `input` payload over the cap is truncated with a marker, never rejected.

Lifecycle

29. `admin-kit uninstall early-access` removes the plugin call and config entry, prints the drop SQL,
    and leaves the database untouched.
30. `doctor` on a host whose schema still has `request_key` reports "stale schema: run generate";
    on a host with `tablesFilter: ['app_*']` warns about `ak_*`.
31. The "upgrade" suite: old-schema database + migration + current test suites green.

## Phased delivery

Cut as separate tickets; each ships on its own and the order matters.

| Phase | Ticket (to create)              | Content                                                                                                                                                                                                                 | Depends on          |
| ----- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 0     | NIW2-304, NIW2-303 (in flight)  | Indexes, FK defaults, Prisma relations, snapshots; email trust, admin check, action error text.                                                                                                                         | —                   |
| A     | AK-15 Namespace and core plugin | `adminKit()`, `tablePrefix`, snake_case `modelName`, `decidedBy`, playground/example migration, generator snapshots, docs "where the tables live".                                                                      | 0                   |
| B     | AK-16 Subject model             | `subject` option, `subjectId` rename with alias, `authorize`, display resolution, composite unique replacing `requestKey`, waitlist `link` endpoint, panel subject cell. Starts with the Prisma composite-unique spike. | A                   |
| C     | AK-17 Host methods v2           | `KitContext`, `KitDb`, `before*` veto, `on*` at-most-once, `ActionError`, `authorize`, `input` (if Q5 approved), bounded bulk hooks, docs "pass a method".                                                              | B                   |
| D     | AK-18 Audit log                 | `ak_audit_log`, `audit: false`, event ids, panel timeline, `GET /admin-kit/audit`.                                                                                                                                      | C (needs event ids) |
| E     | AK-19 Lifecycle CLI             | `schema`, `uninstall`, `doctor` upgrade and `tablesFilter` checks, upgrade test suite, release notes template.                                                                                                          | A (usable after A)  |

A and E can run in parallel after A's schema is fixed; B, C, D are sequential. The breaking release
is cut after D so hosts migrate once; A to D merge behind the same `feat!:` series into `main` but the
release PR is held until D lands (release-please's rolling PR makes this a matter of not merging it).

## Non-goals

- A job queue, outbox table, retry button or webhook delivery. Hosts with a queue enqueue in a hook.
- Kit-owned migrations or a dedicated Postgres schema (open question 1).
- Polymorphic subjects or several subject types per add-on instance (open question 2); designed as the
  reopen path in ADR 0503, not built.
- Retention, anonymization, GDPR export automation (open question 4).
- Row-level security or per-tenant partitioning of kit tables.
- Renaming the public model keys or the endpoint paths.
- Changing the panel beyond a subject cell, action forms (if approved) and an audit timeline.
- Anything already owned by NIW2-303 or NIW2-304.

## Sources and unverified claims

- Better Auth 1.7.7 behaviour: read from `node_modules/.bun/better-auth@1.7.7*/…/dist` and
  `@better-auth/core@1.7.7` `dist/db/type.d.mts`, `adapter/index.d.mts`, `db/with-hooks.mjs`,
  `db/get-migration.mjs`, and the Drizzle adapter's `generate-drizzle-schema-*.mjs`.
- **Unverified:** that the Prisma generator emits `@@unique([a, b])` for a table index with
  `unique: true` (it emits `@@index` for non-unique ones in NIW2-304's snapshot). Phase B's first task.
- **Unverified:** the exact Drizzle variable and Prisma model names produced for a snake_case
  `modelName` (`ak_waitlist_entry` / `Ak_waitlist_entry` expected). Phase A's first snapshot answers it.
- **Unverified:** `json` field type output per generator and dialect (SQLite `text`, pg `jsonb`?).
  Phase D's first snapshot answers it; fallback is `text` with the kit serializing.
- Rails, Django, PostgreSQL, Supabase, LaunchDarkly, Unleash, WorkOS, Stripe, microservices.io: URLs
  in "Research". Clerk's data model, PostHog groups, Auth0/Clerk/Supabase audit shapes, Prisma/Drizzle
  plugin ecosystems: from memory, marked as such.
- Audit input: `/Users/cristiansotomayor/Documents/Workspace/Personal/admin-kit-wt/_audit/findings.md`,
  "Database analysis". Its recommendations were treated as input; D1b, D3, the authorization
  requirement in D2 and `decidedBy` without FK depart from it.
- NIW2-304's ADR-0101 and ADR-0102 (on branch `feature/niw2-304-…`, not yet merged): accepted as
  given; this spec adds no FK that would violate ADR-0102 and relies on ADR-0101 for `onDelete`
  defaults.

## Change log

| Date       | Change                                   | Approved by |
| ---------- | ---------------------------------------- | ----------- |
| 2026-10-12 | Proposed. Awaiting the owner's decision. | —           |
