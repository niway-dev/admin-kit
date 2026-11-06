# ADR 0101: Referential actions for kit references into host tables

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `packages/core/src/fields.ts` (`toDbField`) on branch
  `feature/niw2-304-ak-10-data-layer-integrity-indexes-prisma-output-fk-defaults`, commit
  `3aab2be`; spec `docs/specs/NIW2-304-ak-10-data-layer-integrity.md`

## Context

The kit's tables live in the host's database and point at the host's rows: the kit's own
`userId` columns, and any `additionalFields` entry a host declares with `references`. Deleting a
host row then has to do something to the kit row, and the kit decides what by emitting an
`ON DELETE` action through Better Auth's schema (`references.onDelete`), which every generator
(Drizzle, Prisma, Kysely `migrate`) turns into a foreign-key constraint.

Until this decision `toDbField` defaulted every extra reference to `set null`, chosen so that a
host delete would never destroy a waitlist entry. That default is impossible for a required
field: the column is `NOT NULL`, so `ON DELETE SET NULL` makes the host's `DELETE` fail with a
constraint error inside code that knows nothing about the kit. The audit (2026-10-12, "Database
analysis") found this by reading `toDbField`; it was never caught because no test deleted a host
row referenced by a required extra field.

Owner goal that bounds the choice: the kit has "its own place, never in the way". A kit table
must not make a host operation fail.

Better Auth 1.7.7 defaults `onDelete` to `cascade` (type doc, and all three generators use
`|| "cascade"`), and none of its bundled plugins sets `onDelete` explicitly. Prisma's own
defaults (from memory) are `SetNull` for an optional relation and `Restrict` for a required one.

## Decision

For a reference declared through `additionalFields.references`:

1. An **optional** field defaults to `onDelete: 'set null'`. The kit row survives; the link is
   cleared.
2. A **required** field defaults to `onDelete: 'cascade'`. The kit row goes with its parent.
3. `required: true` combined with `onDelete: 'set null'` is **rejected when the plugin is
   constructed** with an error naming the field, the referenced model and the two valid fixes
   (`cascade` or `restrict`, or make the field optional). `required: true` with `set default` is
   rejected too, because `additionalFields` cannot declare a column default.
4. An explicit `restrict`, `no action` or `cascade` is honoured as written.

The kit's own references keep their existing, explicit actions: `waitlistEntry.userId` optional
with `set null` (an entry outlives the account that claimed it), `earlyAccess.userId` required
with `cascade` (a request has no meaning without its account).

## Alternatives rejected

- **`restrict` for required references** (Prisma's default). Gives up the owner's "never in the
  way" goal: the kit table would block host deletes the host never wrote code for.
- **`cascade` everywhere** (Better Auth's default). Gives up waitlist entries when the matching
  account is deleted, which loses the one thing the waitlist exists to keep.
- **Silently downgrading `required` + `set null` to `cascade`.** Gives up the host's ability to
  notice that its declaration could not mean what it said.
- **No default; make `onDelete` mandatory.** Gives up the one-line `references: { model }`
  escape hatch the docs promise.

## Consequences

- A host that declared a required reference before this change had a constraint that failed on
  delete. After regenerating its schema the constraint becomes `ON DELETE CASCADE`; a host that
  wants the delete blocked must now say `restrict` explicitly. The spec's migration notes carry
  this.
- Construction-time errors mean a misdeclared field stops the server at boot, not at the first
  host delete in production.
- The policy is reusable: a typed `subject: { model, onDelete }` option (NIW2-308 D2) or an
  audit table referencing `user` (D5) inherits these defaults without a new decision.

## Non-goals

- This ADR does not decide which host models a kit model may reference, or how many times
  (ADR-0102).
- It does not add `ON UPDATE` actions; Better Auth's schema has no option for them and the
  generators emit the dialect default.
- It does not change the kit's own two references.

## Reopen when

- Better Auth adds a column-default option to `DBFieldAttribute` (then `set default` becomes
  expressible and the rejection in point 3 should be revisited), or changes its own `onDelete`
  default away from `cascade`.
- NIW2-308 introduces a typed subject reference whose delete semantics must differ per subject
  type (for example, an organization delete that must keep its members' entries).
- A host reports that a cascade removed kit rows it expected to keep, which would mean the
  required/optional split is the wrong axis for the default.
