# ADR 0102: One foreign key per host model in a kit model

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `assertDistinctReferences` in `packages/core/src/fields.ts`, called from
  `buildSchema` in `packages/waitlist/src/model.ts` and `packages/early-access/src/model.ts`,
  branch `feature/niw2-304-ak-10-data-layer-integrity-indexes-prisma-output-fk-defaults`,
  commit `3aab2be`; spec `docs/specs/NIW2-304-ak-10-data-layer-integrity.md`

## Context

Both kit models already reference `user` through `userId`. A host can add more references with
`additionalFields.references` (for example `invitedBy: { references: { model: 'user' } }`), and
the first schema snapshot tests did exactly that: the `custom` fixture declared
`orgId: { references: { model: 'user' } }`.

Better Auth's Prisma generator (`auth` 1.7.7, `generatePrismaSchema`) names the relation field
after the referenced model (`user User? @relation(...)`) and never writes a relation name. Two
references to the same model therefore collapse into one field carrying two `@relation`
attributes, which Prisma rejects, and the generated `User` model gets one back-relation where
Prisma needs two named ones. The snapshot test locked the invalid output in instead of failing
(audit 2026-10-12, "Other data findings").

The Drizzle generator handles the case (it suffixes relation keys and names the relations when a
model has several foreign keys to one target), and Kysely `migrate` has no relations at all.
The plugin, however, is constructed before any adapter exists and its schema must be valid for
whichever generator the host runs.

## Decision

A kit model holds at most **one** foreign key per host model, counting the kit's own `userId`.
`buildSchema` calls `assertDistinctReferences(additionalFields, ['user'])` and throws at plugin
construction when:

- an extra field references `user` (already taken by `userId`), or
- two extra fields reference the same model.

The error names the field, the model, the reason (the Prisma generator writes no relation name)
and the two fixes: reference a different model, or store the id as a plain `string` field
without `references`. The rule is enforced on every adapter, not only Prisma.

The schema test fixtures reference a model other than `user` (`session`) so a cross-model
reference stays covered by every generator and dialect snapshot. Each `schema.test.ts` also runs
a structural lint over the Prisma output (no duplicate field in a model, no field with two
`@relation` attributes), so a regression in the generator or in this rule fails the test instead
of being snapshotted.

## Alternatives rejected

- **Reject only on Prisma, at plugin `init`, by inspecting the adapter.** Gives up a single
  documented rule for one that depends on the host's ORM; and `auth generate` reads the schema
  without running `init`, so the Prisma case could still slip through.
- **Emit named relations ourselves.** Gives up the generator: the kit would have to post-process
  `schema.prisma`, which the Better Auth CLI owns and merges into the host's file.
- **Allow it and document "Prisma hosts must fix the file by hand".** Gives up "the generated
  schema is the migration", the kit's whole promise for the data layer.
- **Drop the kit's own `userId` relation so the host can have one.** Gives up the foreign key
  that gives `earlyAccess` its cascade and the waitlist its link to the account.

## Consequences

- A host that wants a second link to `user` (inviter, approver) stores the id as a plain string
  without a constraint, or waits for NIW2-308, whose audit log (D5) is the proper home for "who
  decided".
- The restriction is loud and early: a misdeclared field fails at server start with the fix in
  the message.
- The `custom` fixture's `orgId → session` reference is artificial; it exists to exercise the
  generators, not to suggest a product use.

## Non-goals

- This ADR does not decide referential actions (ADR-0101).
- It does not restrict how many **different** host models a kit model may reference.
- It does not add relation-name support to Better Auth; that is upstream work.

## Reopen when

- Better Auth's Prisma generator emits relation names (or accepts a `relationName` field option),
  at which point the rule can be relaxed to a duplicate-field-name check only.
- NIW2-308 decides a typed subject (D2) whose default model is not `user`, which changes the
  `taken` list `buildSchema` passes.
- A host needs two constrained references to one model and is not on Prisma, and the cost of
  the plain-string workaround is shown to be real (a concrete integrity bug, not a preference).
