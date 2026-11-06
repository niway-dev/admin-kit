# NIW2-304: AK-10 Data layer integrity: indexes, Prisma output, FK defaults

> Design spec, **proposed** (not yet approved by Cristian). Written after the audit of 2026-10-12 and against the work-in-progress commit already on this branch.
> Path: `docs/specs/NIW2-304-ak-10-data-layer-integrity.md` · Linear: https://linear.app/niway/issue/NIW2-304 · PR: niway-dev/admin-kit#13 (draft) · Epic: NIW2-245 (Admin Kit v0.1) · Better Auth 1.7.7 · ADRs: [0101](../adr/0101-referential-actions-for-kit-references.md), [0102](../adr/0102-one-foreign-key-per-host-model.md)

## One-minute block

### Summary

The kit's two tables (`waitlistEntry`, `earlyAccess`) live in the host's database and are built by whichever Better Auth generator the host uses (Drizzle, Prisma or Kysely `migrate`). The audit found that the data layer was correct but fragile: no index on any column the panel filters or sorts by, an invalid Prisma schema whenever a model referenced `user` twice (locked in by a snapshot test), every extra reference defaulting to `onDelete: 'set null'` even on a NOT NULL column (the host's delete would fail), snapshots for one dialect per generator only, and a playground whose physical table names no generator produces.

This spec fixes integrity **without changing the data model**: indexes are declared in the plugin schema through Better Auth's own `index` / `indexes` options so every generator emits them; references are validated when the plugin is constructed; referential actions default per nullability; the playground follows the Drizzle generator's names; the snapshot matrix covers every generator and dialect. The namespace, subject and audit redesign stays in NIW2-308 and nothing here forecloses it.

The branch already carries one work-in-progress commit (`3aab2be`) implementing most of this. The [repository state](#repository-state) section says, per item, what is implemented, partial or pending; the spec is the contract the remaining work and the review are measured against.

### Decisions

| #   | Decision                                                                                                                                                                                                                                                              | Why                                                                                                                                                                                                                                          | ADR                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| D-A | Indexes are declared in the plugin schema (`index: true` per field, table-level `indexes`), never shipped as SQL. Each model gets one composite index `(status, <default sort column>)` plus a single-column index on every column the panel filters or sorts by.     | Better Auth 1.7.7 consumes both options in the Drizzle and Prisma generators and in `auth migrate`, so one declaration reaches every host. The composite serves the default panel view and its `status` prefix serves the per-status counts. | none (spec)                                                       |
| D-B | Referential-action defaults for `additionalFields.references`: optional field → `set null`, required field → `cascade`. `required` with `set null` or `set default` is rejected when the plugin is created.                                                           | NOT NULL + SET NULL fails at the host's `DELETE`. Cascade keeps kit rows from ever blocking a host operation (owner goal "never in the way") and is what Better Auth and its plugins do.                                                     | [ADR-0101](../adr/0101-referential-actions-for-kit-references.md) |
| D-C | A kit model may hold **one** foreign key per host model; `user` is already taken by the kit's own `userId`. A second reference is rejected when the plugin is created, for every adapter.                                                                             | Better Auth's Prisma generator names the relation field after the target model and writes no relation name, so two references collapse into one invalid line. The plugin cannot know the host's ORM at construction.                         | [ADR-0102](../adr/0102-one-foreign-key-per-host-model.md)         |
| D-D | An extra field with `references` is indexed by default; `FieldDef` gains `index?: boolean` (opt-out for references, opt-in for any extra field).                                                                                                                      | Postgres and SQLite do not index foreign-key columns; a host delete with `set null` / `cascade` otherwise scans the kit table. Better Auth's own `session.userId` is `index: true`.                                                          | none (reversible default); **pending**                            |
| D-E | `stats` stays N parallel `COUNT`s, one per status, each served by the `status` prefix of the composite index.                                                                                                                                                         | The host adapter (`RecordStore`) has no GROUP BY; adding one for N ≤ 4 cheap indexed counts widens the adapter contract for no measurable gain.                                                                                              | none                                                              |
| D-F | The waitlist email search stays `contains` (`LIKE '%q%'`) and is documented as not index-backed; the status filter narrows the scan first.                                                                                                                            | The panel's search is a substring search; a prefix-only search would be a UX regression. Trigram or full-text indexes are the host's choice.                                                                                                 | none                                                              |
| D-G | The playground and the docs follow the Drizzle generator's physical names (`waitlist_entry`, `early_access`); model keys stay `waitlistEntry` / `earlyAccess`. The Prisma and Kysely physical names (`waitlistEntry`, `earlyAccess`) are documented as what they are. | The playground is a Drizzle host and must look like `auth generate` output; the CLI scripted test already asserts that output. Names differ per generator and the docs must say so honestly.                                                 | none (reversible; NIW2-308 D1 may rename again)                   |
| D-H | Snapshot matrix per variant and add-on: Drizzle {pg, sqlite, mysql} × Prisma {postgresql, sqlite, mysql}, plus a structural Prisma lint (no duplicate field, no field with two `@relation`).                                                                          | A snapshot diff is a host migration. MySQL output differs in column types; the Prisma failure the audit found is exactly what the lint catches.                                                                                              | none                                                              |
| D-I | Upgrade path: additive for Postgres and SQLite hosts (new indexes only); MySQL hosts also get column type changes on indexed strings; the playground takes drizzle-kit migration `0003`.                                                                              | Better Auth `migrate` adds tables, columns and indexes and never drops or alters; Drizzle/Prisma hosts regenerate and diff.                                                                                                                  | none                                                              |

### Open questions (for Cristian)

1. **D-D default index on reference fields.** Adding it changes the `custom` snapshots again and adds one index per extra reference. Accept the default (recommended), or make `index` opt-in only?
2. **D-C for non-Prisma hosts.** The Drizzle generator handles two foreign keys to one model (it suffixes the relation names). Should the rejection become adapter-aware at plugin `init` (allow on Drizzle/Kysely, reject on Prisma)? Recommendation: no in v0.x; one rule is easier to document and the schema is generated before `init` runs anyway.
3. **Prisma validation depth.** The structural lint catches the known failure. A real `prisma validate` needs the `prisma` CLI as a devDependency (large) or `@prisma/internals`. Is the lint enough for v0.x?
4. **Example app rename.** `examples/tanstack-start` still uses `waitlistEntry` / `earlyAccess` physical names. NIW2-307 rewires it with the real CLI, which emits the snake_case names. Leave it to NIW2-307 (recommended) or rename here?
5. **Release type.** The change is schema-additive but every host must run a migration. `fix:` (patch) is proposed; say if you want `feat:` so the changelog flags the migration.

### Out of scope

- Table namespace / prefix, subject reference redesign, host methods, audit log, uninstall, status CHECK (NIW2-308 D1–D7). This spec only notes where its findings feed that design.
- `position` uniqueness under concurrency (S8) and bulk batching (S9): NIW2-303.
- Server-side search and pagination for the early-access panel section (loads up to 5,000 rows client-side today, NIW2-300 follow-up).
- Renaming the example app's tables (NIW2-307, see open question 4).
- Any change to the `RecordStore` / `HostAdapter` contract.

## Repository state

Base of the branch: `feature/niw2-301-ak-08-consumer-example-app-installed-from-the-packed-kit`. Tip: `3aab2be fix(core): indexes, valid Prisma relations and safe FK defaults (work in progress)`. On 2026-10-12 the unit suites of `core`, `waitlist` and `early-access` pass on the tip (106 tests); `bun run verify` as a whole (build, types, CLI scripted test) has not been re-run on the tip.

| Item                                                                              | State       | Evidence                                                                                                                                                                       |
| --------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-A indexes declared in both models                                               | implemented | `packages/waitlist/src/model.ts`, `packages/early-access/src/model.ts`; every snapshot carries them                                                                            |
| D-B referential-action defaults and construction-time rejection                   | implemented | `packages/core/src/fields.ts` `toDbField`; `core.test.ts` covers cascade default, `restrict` passthrough, rejection of `set null` / `set default`                              |
| D-C one reference per host model                                                  | implemented | `assertDistinctReferences` in `fields.ts`, called from both `buildSchema`; `core.test.ts`                                                                                      |
| D-D index on reference fields, `index` option on `FieldDef`                       | **pending** | `FieldDef` has no `index`; `toDbField` emits none                                                                                                                              |
| D-E `stats` as parallel counts                                                    | unchanged   | was already `Promise.all` of one `count` per status; the WIP only added the comment. PR #13's body says "a single grouped `stats` query": **inaccurate**, fix the PR body      |
| D-F email search                                                                  | unchanged   | `waitlist/src/service.ts` `list`                                                                                                                                               |
| D-G playground on generator names                                                 | implemented | `apps/playground/src/db/schema.ts`, `drizzle/0003_schema_indexes.sql` (+ snapshot and journal)                                                                                 |
| D-G docs table of physical names                                                  | **partial** | `waitlist.md` / `early-access.md` say Prisma emits `waitlist_entry`; the generator emits `@@map("waitlistEntry")` (see `__snapshots__/default.prisma`). Correct the Prisma row |
| D-H snapshot matrix + Prisma lint                                                 | implemented | 12 snapshots per add-on; `prismaProblems` in both `schema.test.ts`                                                                                                             |
| D-H `custom` fixture no longer references `user` twice                            | implemented | `orgId` now references `session` (an artificial but real host model) so a cross-model reference stays covered                                                                  |
| CLI `add` regex and test strings updated for the multi-line `sqliteTable(` output | implemented | `packages/cli/src/add.ts`, `commands.test.ts`                                                                                                                                  |
| Tests named in [Testing](#testing) that do not exist yet                          | **pending** | waitlist "host deletes a linked user", query-plan assertions, upgrade from the previous schema                                                                                 |
| Docs for D-D and corrected upgrade notes                                          | **pending** | this spec's [Host migration notes](#host-migration-notes) are the source                                                                                                       |

## Context

What the kit owns, and how a host gets the tables, bounds every decision here:

- The plugin declares a Better Auth schema (`modelName`, `fields`, now `indexes`). The host produces the physical tables with one of three generators: `auth generate` for Drizzle (writes `auth-schema.ts`), `auth generate` for Prisma (merges into `schema.prisma`), or `auth migrate` (Kysely, applies to the database directly). The kit never ships SQL.
- At runtime the kit talks to the host's database only through Better Auth's adapter (`RecordStore` in `packages/core/src/host.ts`: `create`, `findOne`, `findMany`, `count`, `updateWhere`; operators `eq`, `ne`, `in`, `contains`). No raw SQL, no GROUP BY, no joins.
- Physical names are the generator's, not the kit's. Drizzle: `toSnakeCase(modelKey)` for the table and the columns (`waitlist_entry`, `user_id`). Prisma: model `WaitlistEntry` with `@@map("waitlistEntry")`, columns unmapped (`userId`). Kysely: table `waitlistEntry`, columns `userId`. A `schema.<model>.modelName` rename reaches all three.
- Better Auth's own default for `references.onDelete` is `cascade` (type doc and all three generators), and none of its bundled plugins sets `onDelete` explicitly. Its core tables index `session.userId`, `account.userId`, `verification.identifier`; the `two-factor`, `siwe` and `device-authorization` plugins use `index: true` and table-level `indexes` (the latter with `unique: true`).
- `auth migrate` (`getMigrations`) introspects existing indexes, creates the declared ones that are missing, and throws when an existing index of the same name has different columns or uniqueness. It never drops, renames or alters a column.

Pre-WIP state (the base branch): `email` and `requestKey` unique, nothing else indexed; `toDbField` defaulted every reference to `set null`; snapshots for Drizzle pg and Prisma postgresql only, with the `custom` fixture referencing `user` through `orgId` and so locking in an invalid Prisma model; playground tables `waitlistEntry` / `earlyAccess`.

## Decisions in detail

### D-A Index strategy

**What the panel asks the database.** Waitlist `list`: equality filters on `status`, `source`, `locale`; `contains` on `email`; sort by any base field or extra field (validated enum), default `position`; paginated with `limit ≤ 200`. `stats`: one `count` per status. `join`: `ORDER BY position DESC LIMIT 1` on every public join, plus a lookup by unique `email`. Early access `list`: equality on `status`, `feature`, `userId`; default sort `createdAt desc`; `stats` per status; `request` / `hasEarlyAccess` by unique `requestKey`.

**Declared indexes.**

| Model           | Composite (table-level) | Single-column (`index: true`)                                      | Already unique |
| --------------- | ----------------------- | ------------------------------------------------------------------ | -------------- |
| `waitlistEntry` | `(status, position)`    | `position`, `source`, `locale`, `userId`, `createdAt`, `decidedAt` | `email`        |
| `earlyAccess`   | `(status, createdAt)`   | `userId`, `feature`, `createdAt`, `decidedAt`                      | `requestKey`   |

The composite serves the default view (status filter + default sort) and, through its prefix, the per-status counts. `position` alone serves `join`'s hot path and the unfiltered default sort. `createdAt` / `decidedAt` serve the sort toggles. `source` / `locale` / `feature` serve the facet filters. `userId` serves the host's `ON DELETE` lookups and the early-access per-user filter.

**Naming.** Better Auth names indexes `<modelKey>_<fields>_idx` (`waitlistEntry_status_position_idx`), using the model key even when the Drizzle table is snake*case: the same convention as its own `session_userId_idx`. The Drizzle generator emits every index with its name; the Prisma generator emits `map:` for table-level indexes and bare `@@index([...])` for field-level ones, whose Prisma default name (`<table>*<column>\_idx`, from memory) coincides. A `modelName` rename renames the indexes with it.

**MySQL.** An indexed string cannot be `TEXT`: the generators switch indexed string columns to `varchar(255)` (Drizzle) or `@db.VarChar(191)` / `@@index([col(length: 191)])` (Prisma), and the composite's `status` becomes `varchar(191)`. Observed in `default.drizzle-mysql.txt` and `default.prisma-mysql`.

**State of the art.** Better Auth core tables and plugins (above). Drizzle and Prisma both index what the application filters by, with composite indexes ordered equality-column first and sort-column last (from memory, Postgres planner conventions; the "use the index" rule for `WHERE a = ? ORDER BY b` is `(a, b)`).

**Strongest counter-argument.** Seven indexes on a waitlist table is more than its write volume justifies, and `source` / `locale` are low-cardinality columns a planner will often ignore in favour of a scan. Accepted because every index here is a direct answer to a panel control, writes are rare (one row per join), and removing an index later is as cheap a migration as adding one. The alternative of indexing only the composite was rejected because the sort toggles and facet filters would then scan, which is the audit's finding restated.

### D-B Referential-action defaults

Decision and reasoning are in [ADR-0101](../adr/0101-referential-actions-for-kit-references.md). Summary: optional reference → `set null` (the entry survives the host row), required reference → `cascade` (a NOT NULL column cannot be nulled; the row goes with its parent). `required` + `set null` and `required` + `set default` throw at plugin construction with a message that names the field and the fix. An explicit `restrict` or `no action` is honoured.

The kit's own references are unchanged: `waitlistEntry.userId` optional, `set null`; `earlyAccess.userId` required, `cascade`.

### D-C One foreign key per host model

Decision and reasoning are in [ADR-0102](../adr/0102-one-foreign-key-per-host-model.md). Summary: `assertDistinctReferences(fields, ['user'])` runs in both `buildSchema`; the error tells the host to store the id as a plain field or reference another model. The rule applies on every adapter because the plugin is constructed before any adapter exists and the generated schema must be valid for whichever generator the host runs.

### D-D Index reference fields by default (pending)

Add `index?: boolean` to `FieldDef`. `toDbField` sets `index: def.index ?? Boolean(def.references)`. The panel cannot filter by extra fields, so plain extra fields stay unindexed unless the host opts in; a reference field is indexed unless the host opts out.

**State of the art.** MySQL InnoDB creates an index for every foreign key automatically; Postgres and SQLite do not (from memory, well established). Better Auth indexes its own `userId` foreign keys.

**Strongest counter-argument.** It is an index nobody asked for on a column the panel never filters, and it changes snapshots for hosts already using `references`. Accepted because the cost is one small index per reference and the failure it prevents (a host delete scanning the kit table for every parent row deleted) is invisible until the table is large.

### D-E `stats`

Kept as `Promise.all` of one `count({ status })` per status. A grouped query would need a new adapter method and a Better Auth adapter capability that does not exist; four indexed counts on a `(status, …)` prefix are cheap at any realistic waitlist size. **Strongest counter-argument:** four round-trips where one would do. Accepted; revisit only if NIW2-308 adds a raw-query capability to the host adapter for other reasons.

### D-F Email search

`contains` compiles to `LIKE '%q%'` and cannot use a B-tree index on any dialect. Kept, documented. The status filter (indexed) runs first in the same `WHERE`, which is the common case in the panel. Prefix search (`starts_with`, index-backed with `text_pattern_ops` on Postgres, from memory) was rejected because the panel promises substring matching. A host needing fast substring search adds `pg_trgm` or full-text on its side; the kit does not generate dialect-specific extensions.

### D-G Physical names

The playground's hand-written Drizzle schema used `waitlistEntry` / `earlyAccess` as physical names, while `auth generate` for Drizzle writes `waitlist_entry` / `early_access` and the CLI scripted test (`packages/cli/src/commands.test.ts`) asserts that output. The playground now follows the generator; migration `0003_schema_indexes.sql` renames both tables, rebuilds them (drizzle-kit's SQLite strategy for FK-bearing tables, data copied inside the migration) and creates the indexes. The CLI's `doctor` already accepts the model key, its snake_case form, or a configured `tableNames` rename.

The docs table must state the three names honestly: Drizzle `waitlist_entry`, Prisma `@@map("waitlistEntry")`, Kysely `waitlistEntry`, and `schema.<model>.modelName` for a host's own name. The current WIP docs say Prisma emits `waitlist_entry`; that row is wrong.

**Strongest counter-argument.** NIW2-308 D1 (recommendation: configurable prefix, default `ak_`, snake_case) would rename the playground tables a second time. Accepted: the playground has no production data, a second rename is one drizzle-kit migration, and leaving the playground unlike generator output keeps misleading anyone who copies it (the audit's consumer build hit exactly this).

### D-H Snapshot matrix

Each add-on snapshots `default` and `custom` variants for Drizzle `pg` / `sqlite` / `mysql` and Prisma `postgresql` / `sqlite` / `mysql` (`generateDrizzleSchema`, `generatePrismaSchema` from `auth/api`), and asserts `prismaProblems(code)` is empty before comparing. The lint is deliberately narrow: duplicate field names in a model and a field carrying more than one `@relation`. It is not `prisma validate` (open question 3). Kysely output is exercised by the test harness, which runs `getMigrations` on in-memory SQLite and so creates the real indexes.

### D-I Upgrade

See [Host migration notes](#host-migration-notes).

## What this does not foreclose (NIW2-308)

- **D1 prefix / namespace:** every index name and `@@map` follows `modelName`, so a prefix applied through `modelName` renames indexes and tables together. Nothing here hard-codes a physical name outside the playground and the docs.
- **D2 typed subject:** the composite indexes key on `status`, not on `userId`; a `subjectId` rename moves one single-column index. ADR-0101's defaults are exactly the policy a typed `subject: { model, onDelete }` option would inherit.
- **D3 composite unique:** Better Auth 1.7.7's `DBTableIndex` supports `unique: true` on a multi-field index (`device-authorization` uses it). The repo docs' claim that "Better Auth schemas have no composite unique index" is **no longer true** for 1.7.7; `requestKey` stays as is here, and NIW2-308 should re-decide D3 with this fact.
- **D5 audit table:** inherits D-A (index what the panel filters) and ADR-0101 when it references `user`.

## Testing

Failures this change must survive, each becoming one owner test in the implementation:

1. **Host deletes a referenced user.** Early access: the entry disappears (exists, cascade test in `early-access.test.ts`). Waitlist: the entry survives with `userId = null`, `status` unchanged, and `list` still returns it (**pending**). Both run through the harness's real `node:sqlite` database, which enforces foreign keys by default (the existing cascade test depends on it).
2. **Required extra reference + host delete.** With `{ required: true, references: { model: 'session' } }` on the `custom` fixture, deleting the session deletes the entry rather than failing the host's `DELETE` (**pending**; the construction-time rejection of `set null` is already tested).
3. **Construction-time rejections.** `required` + `set null`, `required` + `set default`, second reference to `user`, two references to one model: all throw with a message naming the field (exists, `core.test.ts`).
4. **Generator output validity per adapter and dialect.** Snapshots for the six generator × dialect pairs per variant (exists); Prisma structural lint (exists); the Drizzle output type-checks and `drizzle-kit generate` accepts it, covered end to end by the CLI scripted install on the generated `auth-schema.ts` (exists for sqlite; **pending** confirmation it still passes on the tip).
5. **Upgrade from the current schema.** Create the tables from the base branch's schema (no indexes) in SQLite, run `getMigrations` with the new schema: every declared index is created, no table is dropped, rows survive, and a second run is a no-op (**pending**). A conflicting pre-existing index with the same name and different columns makes `getMigrations` throw, which is the documented behaviour, not a failure to hide.
6. **Query plans for the panel's filters.** On the harness's SQLite, `EXPLAIN QUERY PLAN` for `list({ status })`, `list({ status, sortBy: 'position' })`, `stats`, `join`'s `ORDER BY position DESC LIMIT 1`, and early access `list({ status })` / `list({ feature })` / `list({ userId })` report `USING INDEX <name>` (or `USING COVERING INDEX`) and never `SCAN <table>` (**pending**). The email `contains` search is asserted to `SCAN` so the documented limitation is pinned, not accidental.
7. **Playground migration.** `drizzle-kit migrate` on a database at `0002` with rows in both tables reaches `0003` with the rows intact under the new table names (**pending**, can be a script rather than a vitest test).
8. **Docs honesty.** A test or review checklist item that the physical-name table in `waitlist.md` / `early-access.md` matches the snapshots (Prisma row).

## Host migration notes

Every host that installed a version before this change must migrate once. The schema change is additive on Postgres and SQLite; MySQL also changes column types.

- **Kysely hosts (`auth migrate`).** Run `npx auth migrate`. It introspects the existing indexes, creates the missing ones, and does not touch columns. On MySQL it also checks that the indexed string columns fit the index length and reports what it cannot do.
- **Drizzle hosts.** Re-run `npx auth generate` (or `admin-kit add <feature>` once NIW2-307 lands) to refresh `auth-schema.ts`, then `drizzle-kit generate && drizzle-kit migrate`. If the host maintains the schema by hand (as the playground and the example app do), copy the `(table) => [index(...)]` block from the generated file. On SQLite drizzle-kit may rebuild the table; the generated migration copies the rows.
- **Prisma hosts.** Re-run `npx auth generate` to merge the `@@index` lines, then `prisma migrate dev`. MySQL hosts will see `@db.VarChar(191)` on `status` and `(length: 191)` on indexed string columns: an `ALTER TABLE` Prisma generates for them.
- **Hosts with `additionalFields.references`.** A required reference now cascades by default (was `set null`, which could never have succeeded on a NOT NULL column). A host that relied on the previous declaration has a foreign key that failed on delete; after regenerating, the constraint becomes `ON DELETE CASCADE`. A host that wants the row to block the delete sets `onDelete: 'restrict'` explicitly. Two references to one host model, or a reference to `user`, now throw at startup with the fix in the message.
- **Playground.** The app runs drizzle-orm's `migrate()` at boot (`apps/playground/src/db/index.ts`), so the next `bun run dev` applies `0003`: tables renamed to `waitlist_entry` / `early_access`, indexes created, rows copied.
- **Example app (`examples/tanstack-start`).** Unchanged by this ticket; NIW2-307 regenerates it with the real CLI.
- **Rollback.** Dropping the indexes restores the previous state exactly on Postgres and SQLite; on MySQL the column types stay widened, which is harmless.

## Sources and unverified claims

Read for this spec: `@better-auth/core` 1.7.7 `dist/db/type.d.mts` (field `index`, `references.onDelete` default `cascade`, `DBTableIndex` with `unique`); `auth` 1.7.7 `dist/api.mjs` (Drizzle generator: `toSnakeCase` names, index emission and naming, relation suffixing for repeated FKs; Prisma generator: `@@map(modelKey)`, relation field named after the target model with no relation name, `map:` on table indexes); `better-auth` 1.7.7 `dist/db/get-migration.mjs` (index introspection, `toBeAddedIndexes`, no drop/alter paths); the `two-factor`, `siwe`, `device-authorization` plugin schemas; the audit `_audit/findings.md`; the WIP commit and every snapshot it produced; the general-knowledge pages `conventions/design-workflow.md`, `conventions/adr-pattern.md`, and the "Prefix your tables" rule in `api/centralized-auth-service.md`.

From memory, not re-verified: Prisma's default referential actions (`Restrict` for required relations, `SetNull` for optional ones); Prisma's default index naming `<table>_<columns>_idx`; Drizzle's `.references()` default of no action; MySQL InnoDB auto-indexing foreign keys while Postgres and SQLite do not; `text_pattern_ops` / `pg_trgm` for prefix and substring search on Postgres.

Not verified: that `bun run verify` passes on the tip as a whole (unit suites of the three packages pass; build, types and the CLI scripted test were not re-run for this spec).

## Change log

| Date       | Change                                                   | Approved by |
| ---------- | -------------------------------------------------------- | ----------- |
| 2026-10-12 | Proposed, written against WIP commit `3aab2be` on PR #13 | pending     |
