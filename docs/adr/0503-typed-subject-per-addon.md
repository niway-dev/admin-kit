# ADR 0503: One typed subject per add-on instance, chosen by the host, with a real foreign key

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-308-ak-14-data-model.md`, D2 and D3)

## Context

Both add-ons hard-code `userId` referencing Better Auth's `user`. The owner wants each add-on to
relate to "the id the user wants: user, account, or any table; we just relate them and approve". The
only escape hatch today, `additionalFields.references`, cannot take part in uniqueness, is not indexed
and is not what the panel displays. Early access also carries a derived `requestKey = userId:feature`
column because the repo believed Better Auth had no composite unique; Better Auth 1.7.7 has
table-level `indexes: [{ fields, unique }]` (`@better-auth/core` `DBTableIndex`), and its own
`device-authorization` plugin declares a multi-field unique index (verified by NIW2-304). NIW2-304
also records ADR-0101 (reference `onDelete` defaults) and ADR-0102 (one FK per host model per kit
model); this ADR works inside both.

Prior art splits in two. Rails `belongs_to polymorphic` and Django `GenericForeignKey` store a type
column plus an id with no database FK, document that the ORM cannot join or filter through it, that
no index is created automatically and that deleting the target leaves dangling rows. Better Auth's own
api-key plugin instead stores one `referenceId` and makes the owner kind a plugin option
(`references: "user" | "organization"`), one typed target per instance. LaunchDarkly and Unleash use
kinded contexts with no referential integrity because they evaluate rules, they do not store
approvals.

The owner's framing also hides an authorization problem: when the subject is the signed-in user the
kit knows who may request access for it; for any other model it cannot.

## Decision

1. Each add-on instance has exactly one subject model, configured by the host:
   `subject: { model, field = 'id', onDelete, authorize?, display? }`, default `{ model: 'user' }`.
   `model` is any Better Auth schema key (core, plugin, or host-declared); it must exist in the merged
   schema at `init` or construction fails naming it.
2. The entry stores the subject in one column, `subjectId`, with a **real foreign key** to
   `<model>.<field>` and an `onDelete` (`'cascade' | 'set null' | 'restrict'`) that is either given or
   defaulted per NIW2-304's ADR-0101: waitlist `set null` (optional subject), early access `cascade`
   (required subject); a required column may not use `set null`. The kit never relies on Better
   Auth's implicit default. Per ADR-0102, an `additionalFields.references` to the subject's model is
   refused at construction.
3. There is **no** `subjectType` column on entry tables; the type is the instance's configuration.
4. `authorize({ user, subjectId, db })` decides whether the signed-in user may act for a subject. The
   kit supplies it for `user` (`subjectId === user.id`, body value ignored) and **requires** it for
   any other model; construction fails otherwise. It runs after the endpoint's rate limit (NIW2-303
   [rate limiting](../features/rate-limiting.md)) and a refusal is a 403 that does not reveal whether the subject exists (NIW2-303
   ADR-0002's privacy stance, applied to subjects).
5. The panel never resolves subjects itself: `list` endpoints return `subject: { model, id, label,
   secondary, missing }`, resolved server-side in one batched query per page (or a join when the host
   enabled `advanced.database.joins`) using `display.fields` / `display.label`.
6. Early access uniqueness is a composite unique index on `(subjectId, feature)` declared through
   `indexes`; `requestKey` is removed. Waitlist keeps `email` unique.
7. Stored `userId` is renamed to `subjectId`; `userId` remains a read-only alias in API responses and
   hook payloads for one minor when `model === 'user'` (open question 3 in the spec, recommended yes).

## Alternatives rejected

- **Keep `userId` + `additionalFields.references`:** gives up uniqueness, indexing, display and a
  single meaning of "who is this for".
- **Polymorphic `subjectType` + `subjectId` without FK:** gives up referential integrity, cascade,
  ORM joins and the generators' FK output; the kit would hand-resolve every kind. Rails and Django
  document every one of these costs.
- **Typed FK plus polymorphic opt-in now:** gives up simplicity for a need no host has expressed; kept
  as the designed reopen path below so it is not reinvented.
- **Subject resolution in the panel (client-side fetch per row):** gives up N+1 safety and leaks host
  tables to the browser.
- **Keep `requestKey` beside the composite unique:** gives up one less column hosts must understand
  and keep consistent; kept only as a fallback if a generator cannot emit the composite unique.

## Consequences

- A host can point early access at `organization`, `account`, a `project` table it declared to Better
  Auth, or `user`, and gets a real FK, an explicit cascade rule and a readable panel column.
- A host that wants one add-on for users **and** organizations at once must run two instances, which
  today collide on plugin id and endpoint paths. This is the known limitation; see "Reopen when".
- `authorize` is one more mandatory piece of host code for non-user subjects. It is the honest cost of
  "any table".
- Waitlist's email-based auto-link at sign-up applies only to `model === 'user'` and only for a
  verified email (NIW2-303 ADR-0001); other models link through `POST /waitlist/link` or in `onJoin`.
- Breaking schema change (`subjectId`, `decidedBy`, composite unique, `requestKey` dropped) riding the
  same 0.x release as ADR 0501.
- The Prisma generator's emission of `@@unique([subjectId, feature])` is unverified; Phase B starts
  with that snapshot, with `requestKey` as `returned: false` fallback.

## Non-goals

- Several subject types in one add-on instance.
- Subjects in tables Better Auth does not know about (the FK cannot be generated).
- Soft references (snapshot of subject fields on the entry) for cross-database subjects.
- Changing the waitlist's email-first identity.

## Reopen when

- A host needs one add-on instance to target two or more subject models at once. The designed path:
  opt-in `subject: { kinds: { user: {...}, organization: {...} } }` adds a `subjectKind` column,
  drops the FK for that instance only, indexes `(subjectKind, subjectId)`, and requires a
  `resolve(kind, ids)` per kind; or, cheaper, an `instanceId` option that prefixes plugin id and
  endpoint paths so two typed instances can coexist. Decide between them then.
- Better Auth adds a native polymorphic reference or multi-target FK to its schema model.
- A generator cannot emit the composite unique: `requestKey` returns as a hidden derived column and
  this ADR is amended.
