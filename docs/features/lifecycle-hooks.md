---
title: Lifecycle hooks
description: How waitlist and early-access hooks run, record their outcome, write back, and get retried.
lastVerified: 2026-12-20
paths:
  - packages/core/src/hooks.ts
  - packages/core/src/fields.ts
  - packages/waitlist/src/service.ts
  - packages/early-access/src/service.ts
---

## What it does

The host passes `on*` hooks (`onJoin`, `onApprove`, `onRequest`, ...) that the kit calls after a
transition is saved, typically to send an email. A failing hook never undoes the transition: the
kit records the failure on the entry, reports it to the admin who caused it, and lets an operator
retry it from the panel or the API. Hooks and admin actions can write declared server-only fields
back to their entry with `ctx.patch()`.

## How it works

1. The service saves the transition with a compare-and-set on `status`, so it happens once.
2. `runEntryHook` builds `ctx.event` (`id`, `hook`, `attempt`, `isRetry`) and calls the hook.
3. The outcome lands in the entry's `lastHook*` columns; a failed recording is only logged.
4. Single endpoints answer `hookError`; bulk endpoints list `hookFailures`.
5. `POST /<addon>/retry-hook` claims the retry with a compare-and-set that moves the entry to
   `running`, then runs the same hook with the same `event.id` and `attempt + 1`.
6. A transition that runs no hook clears a failure it made unretryable (approved, then revoked).

## Contracts

- **`event.id`:** `<addon>:<entryId>:<hook>:<ms>`, the time being `createdAt` for `onJoin` and
  `onRequest`, `decidedAt` for the rest. Same across a run and its retries; different for the next
  occurrence of the same hook on the same entry.
- **Retry window:** a hook is retried only while the entry is in the status the hook announced.
- **`ctx.patch()`:** writes declared `additionalFields` only; kit columns and unknown names throw.
- **`ctx.email`** (experimental): the add-on's `email` provider, or undefined. In a lifecycle hook
  the n-th message without a key gets `event.id` (first) or `<event.id>:<n>` as `idempotencyKey`,
  so a retry must build the same messages in the same order. Feature-flag hooks get no default key.

## Decisions

- **The event id includes the transition time.** An early-access entry can be approved, revoked
  and granted again; a fixed `<addon>:<entryId>:<hook>` key would make an email provider drop the
  second, legitimate invite as a duplicate. _Rejected:_ the fixed key the design spec proposed.
  _Reopen when:_ a transition can happen twice in the same millisecond for one entry.
- **Retry is manual and synchronous; there is no queue.** An operator presses Retry; the kit runs
  the hook in the request. _Rejected:_ an outbox and relay (a product of its own; hosts with a
  queue enqueue from the hook with `event.id`). _Reopen when:_ hosts without a queue need
  automatic retries.
- **Latest state on the entry, not a history table.** Five columns give the panel a badge and a
  `hookStatus` filter with one indexed read. _Rejected:_ waiting for the append-only audit log.
  _Reopen when:_ the audit log ships; the columns then stay as its fast projection.
- **A retry is allowed only in the announced status.** Retrying `onApprove` after a revoke would
  announce access the person no longer has.
- **A success does not hide an earlier failure of the same call.** An auto-approved request fires
  `onRequest`, then `onApprove`; if the first failed, the second's success is not recorded.
- **A retry holds a `running` claim, expiring after 10 minutes.** Leaving the entry `failed`
  during the hook let a second operator who read it mid-run claim it too. The expiry frees a claim
  whose process died. _Reopen when:_ a hook legitimately runs longer than 10 minutes.
- **A retried decision hook gets the retrying admin as `actor`.** The original approver is not
  stored, and an auto-approval's `null` becomes the operator. _Reopen when:_ the audit log
  records who decided.

## Gotchas

- Only the latest run is kept: a later hook on the same entry replaces an older failure.
- `lastHookError` stores the thrown message as is (one line, 500 characters): keep secrets out.
- Hosts with an existing table must add the five columns with a migration before upgrading.
