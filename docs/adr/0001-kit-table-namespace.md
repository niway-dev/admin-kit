# ADR 0001: Kit tables live under a configurable prefix, spelled snake_case through `modelName`

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-308-ak-14-data-model.md`, D1 and D6)

## Context

The kit adds tables to the host's own database through Better Auth plugin schemas. Today the tables
are named after their model keys (`waitlistEntry`, `earlyAccess`), sit beside `user`, `account`,
`session` with nothing marking them as the kit's, and the generators already disagree about their
spelling: the Drizzle generator snake-cases `modelName` (`waitlist_entry`) while the playground and
the example were written with `waitlistEntry`. A host that ships its own `waitlist_entry` table
collides. Removing the kit means guessing which tables were its.

Better Auth 1.7.7 constrains the options (read from `node_modules`): `modelName` is the physical name
every generator uses (Drizzle after `convertToSnakeCase`, Prisma in `@@map`, Kysely verbatim);
`database.schemaName` puts **all** Better Auth tables in one Postgres schema, including the host's;
`auth migrate` only runs for Kysely and never drops anything. The owner's own rule for shared
databases is "prefix every table, scope `tablesFilter` to the prefix, decide the prefix before the
first push" (`general-knowledge/api/centralized-auth-service.md`).

## Decision

1. Every table the kit contributes gets a physical name `${tablePrefix}${snake_case(modelKey)}`:
   `ak_waitlist_entry`, `ak_early_access`, `ak_audit_log`. The kit sets this as the plugin schema's
   `modelName`, already snake_cased, so Drizzle, Prisma and Kysely emit the identical string.
2. `tablePrefix` is a core option (`adminKit({ tablePrefix })`, ADR 0002), default `'ak_'`, `''`
   allowed. A host `schema.<model>.modelName` override wins over the prefix.
3. Model keys (`waitlistEntry`, `earlyAccess`, `auditLog`) and endpoint paths do not change; only the
   physical names do.
4. The kit never contributes a column to a host table (`user`, `account`, `session`, `verification`).
5. Uninstall is a printed migration: `admin-kit uninstall <addon>` removes the plugin from the host's
   config and `admin-kit.json`, and writes a `DROP TABLE` / `DELETE FROM ak_audit_log WHERE addon = …`
   file for the host to review and run. The CLI never executes SQL against a database.
6. The kit does not create or require a Postgres schema of its own.

## Alternatives rejected

- **Status quo (model keys as names):** gives up collision safety and a greppable owner; keeps the
  generator/playground spelling split.
- **Fixed, non-configurable `ak_`:** gives up fitting a host's existing `tablesFilter` convention for
  no saving; the option is one string.
- **camelCase `modelName` and let generators convert:** gives up a single spelling (Kysely would keep
  camelCase, Drizzle would snake_case).
- **Dedicated Postgres schema for kit tables:** gives up every non-Postgres host and needs the kit to
  own its DDL, because Better Auth's `schemaName` moves all tables, not the kit's. The better
  isolation, at the price of a migration runner per ORM (open question 1 in the spec).
- **CLI runs the drop migration:** gives up the host's review and migration history for a destructive
  step; the owner's `tablesFilter` lesson is exactly about tooling dropping tables it should not.

## Consequences

- Hosts see `ak_*` in their schema files and can filter, grant and back up by prefix.
- Generated code carries the physical name into identifiers: Drizzle exports `ak_waitlist_entry`,
  Prisma names the model `Ak_waitlist_entry` (to confirm with the first snapshot). Hosts who dislike
  it rename through `schema`, which is already supported.
- A breaking 0.x release with a rename migration for the playground and the example; `userId` and
  the old hook names are aliased for one minor (spec, "Migration and compatibility plan").
- The prefix is legibility and collision safety, **not** isolation: the tables remain in the host's
  schema file and migration stream, and `drizzle-kit push` treats them as the host's. The docs say so.
- Hosts that scope `drizzle-kit push` with `tablesFilter` must include `ak_*`; `doctor` warns when it
  does not.

## Non-goals

- Owning migrations or a migration runner for raw Drizzle/Prisma hosts.
- A Postgres schema per kit, or per add-on.
- Renaming model keys, endpoint paths or the `schema` option's shape.
- Any automatic deletion of data.

## Reopen when

- A host without Better Auth wants the kit, or a host asks for the kit's tables in a dedicated
  Postgres schema and cannot move all auth tables there: both mean the kit must own its DDL, and the
  prefix becomes one option among a schema-based one.
- Better Auth adds per-plugin schema placement (a `schemaName` on the plugin schema): then the kit
  offers it beside the prefix.
- The first generator snapshots show identifier names hosts cannot live with
  (`export const ak_waitlist_entry`): then re-decide between snake_case `modelName` and camelCase
  with `@@map`.
