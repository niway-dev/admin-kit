# ADR 0504: Host methods get a typed context; `before*` hooks veto, `on*` hooks run after commit, at most once, with no queue

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-308-ak-14-data-model.md`, D4)

## Context

The owner's third goal is "just pass a method": host code the kit triggers. Today hooks and actions
receive `{ request, logger }` only: no database access, no transaction, no resolved subject, no acting
admin, no way to refuse a transition, no idempotency key, and action failures reach the panel as raw
`error.message` (audit S10). Hooks run after the write, awaited, errors logged and swallowed, never
retried.

Two kinds of host method exist and need different contracts: one that observes a committed change
(send the invite) and one that decides whether the change may happen (refuse approval for an
unverified email, a blocked domain, a full cohort). Better Auth's own `databaseHooks.*.before` abort by
returning `false`; its `organizationHooks.before*` abort by throwing. Transactions in Better Auth are
opt-in per host (`database.transaction`, default `false`; Drizzle adapter `config.transaction ??
false`), so the kit cannot assume one. Stripe's webhook guidance (retries for days, duplicates, stable
event ids, idempotent consumers) and the transactional outbox pattern describe what reliable delivery
costs: a relay, a retry schedule and an inbox of processed ids on the consumer side.

## Decision

1. **One context for hooks and actions**, `KitContext`: `entry`, `subject` (resolved, ADR 0503),
   `actor` (the admin, or null for system transitions), `transition { name, from, to }`,
   `event { id, type, at }`, `db` (`store(model)`, the Better Auth adapter or its transaction adapter,
   `inTransaction`), `request`, `logger`, `audit(note, data)`.
2. **`before<Transition>(input, ctx)`** runs before the compare-and-set write, inside the host's
   transaction when one is enabled. It vetoes by throwing `KitError` (`FORBIDDEN` or `BAD_REQUEST`,
   a code, a public message), which the endpoint returns as that HTTP error; any other throw is a 500.
   It may return `{ patch }` to add fields to the write. A veto is recorded in the audit log
   (`outcome: 'vetoed'`). `before*` exists for every transition, including system ones
   (`beforeComplete`, auto-approve). The kit's own safety rules run first and are not delegated to
   hooks: NIW2-303 ADR-0001 (verified email) still gates `complete` and auto-approve before
   `beforeComplete` or `beforeApprove` is consulted; a hook can only make the kit stricter.
3. **`on<Transition>(payload, ctx)`** runs after the write committed (after the transaction when one
   is enabled), awaited, **at most once** per transition, **never retried**. A throw is logged, recorded
   (`outcome: 'hook_failed'`, message only) and does not change the response or the row. Bulk
   operations run `on*` hooks after the batch with bounded concurrency; one failure never stops the
   rest.
4. **Actions** are `{ id, label, bulk?, authorize?, input?, handler }`. `authorize({ actor, entry })`
   runs per entry before the handler and hides the button when false. `handler(ctx & { input })`
   returns `void | { message }`; a thrown `ActionError(publicMessage)` is shown verbatim, any other
   error is shown as "Action failed" and logged. `input`, when present, is a Standard Schema of flat
   primitives validated server-side before the handler (open question 5; drop if the owner says no).
   Every run writes an audit row.
5. **`event.id`** is the audit row id, identical across the `before*`/`on*` pair of one transition and
   unique across transitions. It is the host's idempotency key when deferring to a queue.
6. **No queue, outbox, retry or webhook delivery in the kit.** The documented pattern for async work
   is one line in the hook: `queue.enqueue(job, { entryId, eventId: event.id })`.
7. No enforced timeout on host methods; the docs state that an awaited hook that hangs hangs the
   request.

## Alternatives rejected

- **Hooks as today plus more fields on the payload:** gives up veto, database access and auditability.
- **Veto by returning `false`:** gives up a reason the panel can show; Better Auth's organization
  hooks chose throwing for the same reason.
- **One callback for before and after (`onApprove` that may throw to veto):** gives up a clear
  commit boundary; a throw after the write would need a rollback the kit cannot guarantee without the
  host's transaction.
- **`on*` hooks inside the transaction:** gives up safety: a slow or failing email send would hold or
  roll back the approval; Better Auth itself runs `after` hooks post-commit.
- **Outbox table + relay (`ak_job`):** gives up scope: a relay, a retry schedule and dead-letter
  handling are a product; hosts with a queue already have them.
- **Detached (fire-and-forget) hooks:** gives up the host's ability to learn the outcome in the
  response and in tests; the audit row still captures it, but the request would lie about
  completeness.
- **Enforced timeout with abort:** gives up a side effect left half-done being visible as such; the
  kit would report "timed out" for an email that was actually sent.

## Consequences

- Hosts can write real rules ("only verified emails", "only members of the org", "cohort full") and
  real reactions (send invite, grant a role via `ctx.db`) without touching the kit.
- Admin-facing errors are curated: `KitError`/`ActionError` messages pass through, everything else
  is generic (aligns with NIW2-303 S10).
- Transaction semantics are explicit: with `database.transaction: true`, a veto rolls back the hook's
  own writes; without it, they persist. The spec names a test for each so the behaviour is chosen,
  not accidental.
- The kit's delivery guarantee is "at most once, in-process, recorded". Hosts needing more enqueue.
- Hook signatures change (`on*` payloads keep their shape; the second argument becomes `KitContext`);
  old names remain for one minor.

## Non-goals

- Retrying failed hooks, a "retry" button, a dead-letter view.
- Webhooks (HTTP delivery of events to a URL).
- Background execution, scheduling or rate limiting of host methods.
- Rich action inputs (nested objects, files, arrays).
- Guaranteeing hook atomicity for hosts without `database.transaction`.

## Reopen when

- A host asks for retries or delivery guarantees the in-process contract cannot give and has no
  queue of its own: then design the outbox (`ak_job`, a relay the host runs, `event.id` as the
  dedupe key), which this ADR has deliberately kept out.
- Better Auth enables transactions by default or exposes a reliable post-commit hook with retry: the
  `on*` contract may then lean on it.
- Hook latency in bulk operations becomes the top complaint even with bounded concurrency: revisit a
  detached mode as an explicit opt-in per hook.
