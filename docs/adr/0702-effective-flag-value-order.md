# ADR 0702: The effective flag value is mode, then grant, then opt-in, then default

- **Status:** Proposed
- **Date:** 2026-11-05
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-654-ak-17-features-add-on.md`, D3, D5)

## Context

Three people can have an opinion about one flag for one user: the owner (everyone on or off, or
"some"), the owner again for one user (a grant), and the user (an opt-in through Labs). The order
in which those opinions win is the whole semantics of the add-on, so it is written down once.

## Decision

For a registry key `k` and a subject `s`:

1. `mode(k) = on` → `true`. `mode(k) = off` → `false`. The owner's global decision wins outright; `off`
   is the kill switch and beats every grant.
2. Otherwise (`targeted`): a `granted` row for `(s, k)` → `true`. When the early-access add-on is
   installed and declares `k`, an `approved` early-access entry for `(s, k)` counts as a `granted`
   row (read-through).
3. Otherwise: if `k` is `labs` and opt-in is allowed and an `opt-in` row exists for `(s, k)` → `true`.
4. Otherwise: the registry default.

Signed-out subjects stop after step 1 and fall to step 4.

## Alternatives rejected

- **Grant beats `off`:** a kill switch that some users can bypass is not a kill switch.
- **Opt-in beats grant revocation:** then revoking a grant does nothing for a user who also opted in;
  the owner must be able to end an experiment for one person by removing opt-in permission (`optInAllowed`), which step 3 honours.
- **Copying early-access approvals into grants:** two rows to keep in sync; read-through has one.

## Consequences

- The table test in the spec enumerates every combination; the function is pure given the three
  inputs and is the only place the order lives.
- `optInAllowed: false` ends an experiment for every opt-in user at once without deleting their rows,
  so turning it back on restores their choice.

## Non-goals

- Percentages, cohorts, time windows.

## What would reopen this

- A host needs a per-user "force off" below a global `on` (a `denied` grant source), which would add a
  step between 1 and 2.
