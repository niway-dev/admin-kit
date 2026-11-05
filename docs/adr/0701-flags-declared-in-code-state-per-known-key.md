# ADR 0701: Flags are declared in code; the backend stores only state per known key

- **Status:** Proposed
- **Date:** 2026-11-05
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-654-ak-17-features-add-on.md`, D1, D2, D4, D6)

## Context

A feature flag service can be a place where the server tells clients what to do. That is the
vulnerability the owner named first: "the code will exist, so we must make sure code cannot be
injected and that the user is authorized from the backend" (2026-11-05). A client that evaluates
rules or expressions sent by a server trusts that server with its behaviour; a client that only
reads booleans for keys it already compiled against can at most switch between paths it shipped.

Kaipu's desktop app already works this way with PostHog: a typed list of names, offline defaults,
and a parser that drops unknown keys.

## Decision

1. The host declares the registry in its own code: typed keys, an offline default, and `labs: true`
   for experiments a user may opt into. Copy (titles, descriptions) belongs to the clients.
2. The backend stores state only for keys in the registry: a mode (`on`, `off`, `targeted`), whether
   opt-in is allowed, grants per user, opt-ins per user. Writing state for an unknown key is a 400.
3. Clients receive a map of key to boolean and drop keys they do not know. Nothing else is ever sent
   for a flag: no rules, no payloads, no code.
4. Grants are written only by admin endpoints behind the access policy chain (ADR 0601). Opt-ins are
   written by the user, only for `labs` keys with opt-in allowed.
5. Non-browser clients use the same endpoints with a bearer session and cache the last map.

## Alternatives rejected

- **A vendor (PostHog, LaunchDarkly) as the flag store:** identity is the vendor's (device ids), the
  admin panel cannot flip flags without a second integration, and per-user opt-in needs the vendor
  to know the user.
- **Rules evaluated client-side from a server-sent definition:** flexible, and exactly the injection
  surface the owner refuses.
- **Flag payloads (JSON values) in 0.x:** useful later for remote configuration, but every payload is
  a contract the client must validate; booleans first.

## Consequences

- A new flag is a code change in the host and in every client, then state in the panel. That is the
  point: flags cannot appear from the outside.
- Dead flags are impossible to create from the panel; cleanup is a code change (Kaipu's NIW2-603
  rule, one cleanup issue per flag, applies).
- The add-on is useless without a typed registry; the docs must make the registry the first step.

## Non-goals

- Percentage rollouts, experiments, remote configuration values.

## What would reopen this

- A host needs non-boolean remote values; then a typed payload schema per key, validated on both
  sides, extends this ADR.
