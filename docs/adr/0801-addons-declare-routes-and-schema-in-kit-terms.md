# ADR 0801: Add-ons declare routes and schema in the kit's own terms; adapters translate

- **Status:** Proposed
- **Date:** 2026-11-05
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** none (design only; spec `docs/specs/NIW2-655-ak-18-ports.md`, D1, D2, D3, D5)

## Context

The README promises a host adapter with Better Auth as the first host. The adapter covers identity
and storage; routes and schema are written directly in Better Auth's API (`createAuthEndpoint`,
`mergeSchema`), so an add-on is a Better Auth plugin by construction and a second host would have to
rewrite every add-on. The owner wants the kit "more malleable, hexagonal: Better Auth now, Auth0 or
Clerk later" and, at the same time, "Better Auth first-class" and "no second adapter yet"
(2026-11-05).

## Decision

1. Four ports in the core: Identity, Store, Transport, Schema.
2. An add-on is a framework-neutral definition (models, routes with `auth` level and input schema,
   hooks, actions). It imports no host library.
3. Adapters translate a definition into a host artifact. The Better Auth adapter is complete and is
   the only adapter in 0.x; the public factories (`waitlist()`, `earlyAccess()`, `features()`,
   `adminKit()`) keep returning Better Auth plugins so hosts change nothing.
4. The admin policy chain (ADR 0601) runs in the core on `auth: 'admin'` routes; adapters only
   provide the session.
5. A lint rule forbids `better-auth` imports outside adapter files.

## Alternatives rejected

- **Keep add-ons as Better Auth plugins and write a second kit for another host:** two kits.
- **Build the Clerk adapter now as the proof:** the owner said not yet; an adapter nobody uses rots.
- **Abstract only Identity (the usual "auth provider" swap):** routes and schema would still be
  Better Auth's, so Clerk would still need Better Auth installed for the kit's tables and endpoints.

## Consequences

- One refactor across every add-on with no visible change for hosts; the tests and snapshots are
  the proof.
- A second adapter becomes a bounded task: four interfaces to implement, with the Better Auth adapter
  as the reference.
- Standard Schema for route inputs (open question 2) would let hosts validate with their own library.

## Non-goals

- Any adapter other than Better Auth in 0.x; migrations for hosts whose schema port cannot generate
  them.

## What would reopen this

- A real host asks for Clerk, Auth0 or a bare router; the first adapter built then is the test of
  these ports, and may amend them.
