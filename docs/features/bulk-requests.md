---
title: Bulk requests
description: How many ids one admin request may carry, and how the panel sends a larger selection.
lastVerified: 2026-12-20
paths:
  - packages/core/src/batch.ts
  - packages/waitlist/src/plugin.ts
  - packages/early-access/src/plugin.ts
  - packages/admin/src/helpers.ts
  - packages/core/src/in-batches.ts
---

## What it does

Admin endpoints that take a list of ids (bulk approve, reject and revoke, `run-action`,
`retry-hook`) accept at most `maxBatchSize` ids per request. The host sets it per add-on; the
panel reads it and splits a larger selection into several requests.

## How it works

1. `waitlist({ maxBatchSize })` and `earlyAccess({ maxBatchSize })` check the value at
   construction (`resolveMaxBatchSize`): an integer from 1 to 500, default 100.
2. Each plugin builds its `ids` schema from it, so a longer list is a `400` before any query runs.
3. `GET /<addon>/config` returns `maxBatchSize`.
4. `inBatches` (`packages/core/src/in-batches.ts`), used by the panel and the CLI, sends the selection in slices of that size, one after another, merges
   the results and shows one summary toast.

## Contracts

- The limit applies to every endpoint that takes `ids`; single-entry endpoints are unaffected.
- A batch that fails (network, session, validation) stops the rest. The batches before it were
  applied; the panel reports their result and the error.

## Decisions

- **The default is 100, not the old fixed 500.** Each id costs a few sequential queries, so 500
  ids meant about 1,500 queries in one request, too many for a Worker's per-request limits. The
  panel chunks, so operators see no difference; only a direct API caller sending more than 100
  ids gets a `400` and must split or raise the limit.
- **Batches run one after another, not in parallel.** Parallel requests would put the same load
  on the database the limit exists to avoid.
- **A failed batch stops the rest but keeps what ran.** Continuing after an auth error would fail
  every remaining batch; hiding the earlier result would make the operator redo applied work.

## Gotchas

- A bulk retry or action still runs each entry's hook or handler in sequence inside one request:
  lower `maxBatchSize` when those are slow.
