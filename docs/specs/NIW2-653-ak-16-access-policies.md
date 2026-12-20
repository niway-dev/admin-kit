# NIW2-653: AK-16 Access policies (adminSince, allowlists, domain, IP, URL token, SSO group)

> **Proposed spec, not approved.** Design only. Nothing in this document is implemented.
> Path: `docs/specs/NIW2-653-ak-16-access-policies.md` · Linear: https://linear.app/niway/issue/NIW2-653 ·
> Epic: NIW2-245 (Admin Kit v0.1) · ADRs: `docs/adr/0601`, `0602` (Proposed; NIW2-653 owns the 0601+ range)

## One-minute block

**Summary.** Today one admin check (`isAdmin`, default "has the `admin` role") decides who may use
the panel and the admin endpoints. This spec turns it into a **policy chain declared in the backend
and evaluated on the server for every admin request**: `adminSince` on the host user, a role, a user
id allowlist, an email-domain allowlist, an IP allowlist, a URL token, an SSO group claim. Policies
combine with `any` (default) or `all`. A denied request answers 403 with the policy that denied it, and
the panel shows that reason instead of a generic "not an admin". `adminSince` becomes the primary admin
fact: `null` is not an admin, a timestamp is an admin and says since when. Kaipu's current rule (a
comma-separated list of user ids in an environment variable) is one line of this configuration.

| #   | Decision                                                                                                                                                                                                                     | Why                                                                                                                                            | ADR                                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| D1  | Admin access is a **policy chain** `access: { policies: [...], mode: 'any' \| 'all' }` on the core plugin `adminKit()`, evaluated by `requireAdmin` after the session is resolved. `isAdmin` and `adminRoles` stay as sugar. | One mechanism for every host; the kit already has the hook (`AdminCheck`), it only needs to become a list with a reason.                       | [0601](../adr/0601-admin-access-is-a-policy-chain.md) |
| D2  | `adminSince: Date \| null` on the host user, added by `adminKit()` as an additional user field. `null` denies, a timestamp grants and records when. It is the default policy when the host declares none.                    | A boolean cannot say since when; a role string cannot either. The owner asked for the date (2026-11-05).                                       | [0602](../adr/0602-adminsince-is-the-admin-fact.md)   |
| D3  | Built-in policies: `adminSince()`, `role(roles)`, `users(ids)`, `emailDomains(domains)`, `ipAllowlist(cidrs)`, `urlToken({ header \| query })`, `ssoGroup({ claim, groups })`, plus `custom(fn)`.                            | They cover what the owner listed: by URL, by IP, by institutional email, by SSO.                                                               | in 0601                                               |
| D4  | Every denial is `KitError('FORBIDDEN', 'POLICY_DENIED', ...)` carrying `{ policy: string }`; the panel renders a reason per policy id in both locales.                                                                       | A 403 without a reason sends the host to the logs.                                                                                             | in 0601                                               |
| D5  | `ipAllowlist` refuses to start unless the host declared trusted proxies, and `urlToken` compares in constant time against a hash and is never logged.                                                                        | [rate limiting](../features/rate-limiting.md) (NIW2-303): the kit never derives a security decision from a forwarded header it did not verify. A token in a URL leaks through logs. | in 0601                                               |
| D6  | Policies are evaluated only after the session is resolved; a policy that throws denies (fail closed); the chain short-circuits on the first grant in `any` mode and the first denial in `all` mode.                          | Order of errors must never turn a crash into an admin session.                                                                                 | in 0601                                               |

**Open questions** (recommended answers in "Open questions"; none decided here):

1. Does `adminSince` live on `user` (additional field) or in a kit table? _Recommend: `user`, through the core plugin's schema contribution; one column, visible to the host._
2. May a policy grant without a session (URL token alone)? _Recommend: no in 0.x; every policy runs after a session exists._
3. Should the panel let an admin set `adminSince` on another user? _Recommend: yes, as a core action with audit (NIW2-308 D5), behind the same chain._

**Out of scope.** Permissions finer than "admin" (per add-on roles); self-service "request admin
access"; Cloudflare Access JWT verification as a policy (a later `custom(fn)` or adapter concern, see
NIW2-655); session management (bans, impersonation) that Better Auth's `admin()` plugin already does.

## Failures this must protect against

- A policy throws (database down, malformed claim) and the request is treated as granted.
- An IP policy reads `X-Forwarded-For` from an untrusted hop and grants.
- A URL token is logged by the host's access log, or compared with `===` (timing).
- The host forgets to configure any policy and the kit silently grants everyone, or denies everyone
  without saying why.
- A `users([...])` list with an empty string or whitespace entry matches an anonymous id.
- Two policies disagree and the mode is not what the host thinks (`any` vs `all`).

## Acceptance criteria

- [ ] `adminKit({ access })` validates the chain at construction: empty chain with no `adminSince`
      column throws a construction-time error naming the fix.
- [ ] Each built-in policy has a grant test, a deny test and a reason test (the `policy` id in the 403).
- [ ] `ipAllowlist` without `advanced.ipAddress.trustedProxies` (Better Auth) throws at construction.
- [ ] `urlToken` never appears in `logger` output in any test; comparison uses `timingSafeEqual`.
- [ ] A throwing policy yields 403 `POLICY_DENIED` with `policy: '<id>'` and an `error`-level log.
- [ ] The panel shows a reason per policy id in `en` and `es`.
- [ ] Kaipu's allowlist (`users(process.env.CONSOLE_ADMIN_USER_IDS.split(','))`) works unchanged.

---

## Problem

`requireAdmin(host, ctx, check)` takes one function. The default, `roleAdminCheck`, reads the `role`
column written by Better Auth's `admin()` plugin. A host that authorizes by user id (Kaipu's Console),
by corporate domain (an internal tool) or by SSO group (an enterprise) has to write the whole check,
and the panel can only say "Admin access is required".

## Design

### Configuration

```ts
import { adminKit, policies } from '@niway/admin-kit'

adminKit({
  access: {
    mode: 'any', // default; 'all' requires every policy to grant
    policies: [
      policies.adminSince(), // default when the list is omitted
      policies.users(process.env.CONSOLE_ADMIN_USER_IDS!.split(',')),
      policies.emailDomains(['niway.dev']),
      policies.role(['admin', 'owner']),
      policies.ipAllowlist(['203.0.113.0/24']), // needs trustedProxies
      policies.urlToken({ header: 'x-admin-token', hash: process.env.ADMIN_TOKEN_SHA256! }),
      policies.ssoGroup({ claim: 'groups', groups: ['admins'] }),
      policies.custom('ops-hours', ({ user, ctx }) => isOpsHours(ctx)),
    ],
  },
})
```

A policy is `{ id: string; check(input: { user: HostUser; ctx: unknown; request: Request | null }) => boolean | Promise<boolean> }`.
`adminSince` reads `user.adminSince`; `HostUser` gains `adminSince?: Date | null`. The Better Auth
adapter (`packages/core/src/better-auth.ts`) maps the column; another identity adapter (NIW2-655)
maps whatever it has.

### Evaluation

```
session?            no  → 401 UNAUTHORIZED
for policy in chain:
  result = try policy.check(...) catch → false (+ error log with the policy id)
  mode any: first true → grant; all false → 403 POLICY_DENIED { policy: last id }
  mode all: first false → 403 POLICY_DENIED { policy: id }; all true → grant
```

### Panel

`useAddons` already distinguishes 401 and 403. The 403 gains `policy`, and the blocked card shows
`panel.forbidden.<policy>` when a string exists, else the generic text. Strings for the built-in ids
in `packages/ui/src/i18n.ts`.

### Relation to the open stack

- NIW2-303 (security) rewrites the default admin check to read the role fresh; this spec keeps that
  as `policies.role()` and builds the chain around it. Land NIW2-303 first or rebase this on it.
- NIW2-308 (data model) introduces `adminKit()`; this spec attaches `access` to it. If NIW2-308 is
  not merged first, `access` is accepted by each add-on as an override exactly like `isAdmin` today,
  and moves to the core plugin when it exists.

## Open questions

1. `adminSince` on `user` (recommended) or in `ak_admin`? A kit table would need a join on every
   admin request and a second place to look for "who is an admin".
2. Session-less grant by URL token: tempting for cron-style admin calls, but it turns the token into a
   credential with no owner. Not in 0.x.
3. Panel action "make admin since now": recommended yes, with audit; it is how the owner stops
   editing a database by hand.

## Dependencies

- Blocked by nothing for the policy chain; `adminSince` as a core-plugin field prefers NIW2-308.
- Kaipu adopts it in NIW2-657.
