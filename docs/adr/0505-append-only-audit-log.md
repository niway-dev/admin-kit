# ADR 0505: An append-only `ak_audit_log` without foreign keys, plus a plain `decidedBy` on entries

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-308-ak-14-data-model.md`, D5)

## Context

Entries record `decidedAt` and nothing else about a decision: not who made it, not whether the host's
hook ran, not why an action failed. Once hosts pass methods that can veto or fail (ADR 0504), "why
did this not happen" needs an answer the admin can see in the panel, and "who approved this" is a
question every admin tool gets asked. Better Auth ships no audit table; Supabase's
`auth.audit_log_entries` (append-only, JSON payload, no FK to users; from memory) and Auth0/Clerk log
streams are the shapes in the field. Better Auth 1.7.7 declares a `json` field type and per-model
`order`, so a payload column and emitting the table last are both expressible in a plugin schema.

## Decision

1. The core plugin (ADR 0502) contributes `auditLog`, physical `ak_audit_log` under the prefix
   (ADR 0501), unless `adminKit({ audit: false })`, in which case no schema is contributed and the
   panel hides the timeline.
2. One row per: transition attempt (`ok` or `vetoed`), `on*` hook outcome (`ok` or `hook_failed`),
   action run (`ok` or `action_failed`). Columns: `id`, `addon`, `entryId`, `subjectModel`,
   `subjectId`, `event`, `fromStatus`, `toStatus`, `actorId`, `actorEmail` (snapshot), `input` (json,
   bounded, default cap 4 KB, truncated with a marker), `outcome`, `error` (message only, never a
   stack), `requestId`, `createdAt`. Indexes: `(addon, entryId, createdAt)`, `subjectId`, `createdAt`.
3. **No foreign keys** from the audit table: not to entries (rows must outlive the entry and the
   add-on's uninstall), not to `user` (a deleted admin's actions stay attributed through `actorEmail`).
4. Append-only: the kit exposes no update or delete endpoint for audit rows. Retention is the host's
   (open question 4; a printed `prune` migration is the recommended later addition).
5. Entry tables gain `decidedBy` beside `decidedAt`: the admin's user id as a **plain indexed string
   column with no FK**. An FK to `user` would put two FKs to `user` on one kit model whenever the
   subject is `user`, which NIW2-304's ADR-0102 forbids (the Prisma generator writes no relation
   names). The panel resolves it in the same batched query it uses for subjects.
6. The row id doubles as `KitContext.event.id` (ADR 0504): the audit row is created before `before*`
   runs and updated with the outcome; it is the only row the kit ever updates in this table, and only
   within the same operation.
7. `GET /admin-kit/audit?addon&entryId&subjectId&limit&cursor` lists rows for the panel's timeline;
   admin-only.

## Alternatives rejected

- **No audit log:** gives up answering "who" and "why not" without the host reading server logs.
- **Columns on the entry (`decidedBy`, `lastError`):** gives up history; an entry has several events
  (veto, approve, hook failure, action runs) and the last one overwrites the rest.
- **Audit through host hooks only:** gives up visibility of the kit's own behaviour for hosts that
  wrote no hook, and duplicates the plumbing in every host.
- **FK from audit rows to entries with cascade:** gives up the record when a host deletes an entry,
  which is exactly when the record matters.
- **FK from audit rows to `user` for the actor:** gives up attribution when an admin account is
  deleted, or forces `restrict` on user deletion, which is "in the way".
- **`decidedBy` as an FK to `user` (`set null`):** gives up ADR-0102 compliance for `user` subjects
  and an invalid Prisma schema is the result; the live relation is resolved in a query instead.
- **Full entry snapshots in the payload:** gives up bounded growth; the input and the outcome are
  enough to reconstruct what was asked.

## Consequences

- A table that grows with every decision and action in the host's database; disabled with one flag;
  bounded payloads; retention explicitly the host's until a `prune` command exists.
- The panel can show an entry timeline and a per-admin activity view without host code.
- Hook and action failures become visible to admins, which is the contract ADR 0504 relies on.
- `json` output per generator and dialect is unverified (SQLite `text`, pg `jsonb` expected); Phase D
  starts with that snapshot, with `text` plus kit-side serialization as the fallback.
- One more table in the breaking 0.x release and in the uninstall migration (`DELETE FROM
  ak_audit_log WHERE addon = …`).

## Non-goals

- Tamper evidence (hash chains, signatures) or write-once storage guarantees.
- Exporting or streaming the log to external systems.
- Retention, anonymization or GDPR erasure automation.
- Auditing reads (who viewed what in the panel).
- Recording host-side effects the kit did not trigger.

## Reopen when

- A host requires compliance-grade audit (tamper evidence, external retention) that an in-database
  table cannot provide: then the log becomes an event stream the host sinks, and this table its
  default sink.
- Audit growth is the top operational complaint and `audit: false` is the common answer: then build
  `prune` and per-add-on sampling before hosts turn it off wholesale.
- The kit gains the outbox from ADR 0504's reopen condition: the audit row and the job row may then
  merge into one event table.
- The Prisma generator learns to name relations (or ADR-0102 is superseded): `decidedBy` may then
  become a real FK with `set null`.
