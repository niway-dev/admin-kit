# ADR 0602: `adminSince` is the admin fact: null denies, a timestamp grants and dates it

- **Status:** Proposed
- **Date:** 2026-11-05
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-653-ak-16-access-policies.md`, D2)

## Context

The kit's default admin fact is the `role` text column that Better Auth's `admin()` plugin writes
(`"admin"`, comma-separated). It says what, not since when, and it belongs to a plugin the host may
not install. The owner asked for a date: "`adminSince` with a date; if null, not an admin; if it has
a timestamp we know when they became one" (2026-11-05).

## Decision

1. The core plugin `adminKit()` adds `adminSince: date | null` (default `null`) to the host's `user`
   model through its schema contribution, with `fieldName` configurable.
2. `policies.adminSince()` grants when the value is a timestamp not in the future and denies on
   `null`. It is the default policy when the host declares no `access`.
3. `HostUser` gains `adminSince?: Date | null`; identity adapters map it.
4. A core admin action "grant admin" sets it to now and "revoke admin" sets it to `null`, both behind
   the policy chain and recorded in the audit log once NIW2-308 lands.

## Alternatives rejected

- **A boolean `isAdmin` column:** cannot answer "since when", which audits and offboarding ask.
- **Only the `role` column:** couples the kit to Better Auth's `admin()` plugin and to one string
  format; a role list cannot carry a date.
- **A kit table `ak_admin (subjectId, since)`:** one more join on every admin request and a second
  place to look for the admin list; the user row is where hosts already look.

## Consequences

- One nullable column on the host's `user` table; `auth migrate` / `generate` add it.
- "Who are the admins and since when" is one query on `user`.
- Hosts that already use the `admin()` plugin keep working through `policies.role()`.

## Non-goals

- An `adminUntil` expiry (a `custom` policy can do it); admin levels.

## What would reopen this

- A host needs several admin scopes per user (then a kit table keyed by scope replaces the column).
