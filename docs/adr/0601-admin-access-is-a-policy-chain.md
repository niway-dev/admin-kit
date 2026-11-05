# ADR 0601: Admin access is a server-side policy chain declared in the backend

- **Status:** Proposed
- **Date:** 2026-11-05
- **Supersedes / Superseded by / Amends:** amends the default admin check of NIW2-303 (ADR-0001 context) by making it one policy among several
- **Implementation:** none (design only; spec `docs/specs/NIW2-653-ak-16-access-policies.md`, D1, D3–D6)

## Context

The kit decides "is this person an admin" through one `AdminCheck` function. Hosts differ: Kaipu's
Console authorizes by a list of user ids in an environment variable; an internal tool wants a
corporate email domain; an enterprise wants an SSO group; a solo founder wants "me, from my office
IP, with a token in the URL". Each host rewrites the check, and the panel can only say "not an
admin". The owner asked (2026-11-05) for access "by URL, by IP, by institutional email, by SSO".

Cloudflare Access solves the same problem in front of a deployment, but only for hosts on Cloudflare
and only at the edge; the kit needs the rule in the backend, where the admin endpoints are.

## Decision

1. `adminKit({ access: { policies, mode } })` declares a list of policies. `mode` is `any` (default)
   or `all`.
2. A policy is `{ id, check({ user, ctx, request }) }`. The kit ships `adminSince`, `role`, `users`,
   `emailDomains`, `ipAllowlist`, `urlToken`, `ssoGroup` and `custom`.
3. `requireAdmin` resolves the session first (401 without one), then evaluates the chain. A policy
   that throws counts as a denial and logs at `error` level with its id.
4. A denial is `KitError('FORBIDDEN', 'POLICY_DENIED')` with `{ policy }`; the panel shows a reason
   per policy id.
5. `ipAllowlist` requires the host to have declared trusted proxies and refuses to construct
   otherwise; `urlToken` compares a hash in constant time and is never written to a log.
6. `isAdmin` and `adminRoles` remain as sugar for `custom` and `role`.

## Alternatives rejected

- **Keep one function and document recipes:** every host re-implements the same six checks; the
  panel never learns why it was denied.
- **Edge-only (Cloudflare Access, a reverse proxy):** not portable; the admin endpoints are still
  reachable by whoever gets past the edge; cannot express "this user since this date".
- **Full RBAC (permissions per add-on and action):** a product of its own; "admin or not" is what
  the panel and every add-on ask today.

## Consequences

- Hosts declare access in one place and the kit evaluates it on every admin request; the panel
  explains denials.
- Two new concepts in the docs: policy and mode. One more string set in the UI package.
- A throwing policy denies, so a misconfigured policy locks the admin out instead of letting
  everyone in; the construction-time checks catch the common misconfigurations.
- Another identity adapter (NIW2-655) must supply `adminSince`, `role`, `email` and the request for
  the built-in policies to work.

## Non-goals

- Permissions finer than admin; session-less grants; verifying a Cloudflare Access JWT (a `custom`
  policy or an identity adapter can do it later).

## What would reopen this

- A host needs per-add-on roles (then RBAC supersedes this ADR), or two hosts need session-less
  admin calls (then a credential policy with its own owner model is designed).
