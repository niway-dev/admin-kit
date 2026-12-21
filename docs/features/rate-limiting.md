---
title: Rate limiting
description: Who limits the add-ons' public endpoints, how the kit tells the host what its limiter needs, and why the kit never reads a client IP itself.
lastVerified: 2026-12-20
paths:
  - packages/waitlist/src/plugin.ts
  - packages/early-access/src/plugin.ts
  - packages/early-access/src/model.ts
  - packages/features/src/plugin.ts
  - packages/core/src/better-auth.ts
  - packages/cli/src/doctor.ts
---

## What it does

The add-ons' public endpoints declare per-IP rate rules that Better Auth's own limiter applies,
with the host's IP configuration. Where the kit needs a bound of its own, it keys it on the
resource (the email, the user and feature), never on the caller's IP.

## How it works

1. Each plugin declares Better Auth plugin `rateLimit` rules:
   - waitlist: `/waitlist/join` 5 per 60 s, `/waitlist/status` 30 per 60 s;
   - early access: `/early-access/request` 10 per 60 s, `/early-access/status` 60 per 60 s,
     overridable per endpoint through `earlyAccess({ rateLimit })`, or `rateLimit: false` to drop
     them;
   - features: `/features/me`, `/features/labs` and `/features/opt-in` share one rule, 60 per
     60 s, overridable through `features({ rateLimit })` or dropped with `rateLimit: false`.
2. Better Auth resolves the IP from `advanced.ipAddress.ipAddressHeaders` (default
   `x-forwarded-for`). A single value is trusted; a comma-separated chain only with
   `trustedProxies`. Otherwise every request shares one `no-trusted-ip|<path>` bucket.
3. In `init`, each add-on calls `warnUnsafeRateLimitConfig`: when the limiter is on and neither
   `ipAddressHeaders`, `trustedProxies` nor `disableIpTracking` is set, Better Auth's logger
   warns once per auth instance.
4. `admin-kit doctor` reads the auth file's source: it warns when no `advanced.ipAddress` block
   names `ipAddressHeaders`, `trustedProxies` or `disableIpTracking: true`, whether or not the
   limiter is on (it cannot see the runtime `rateLimit.enabled`), and fails when
   `disableOriginCheck` or `disableCSRFCheck` is turned on.
5. Writes stay idempotent on their natural key: one row and one `onJoin` per normalized email, one
   request per user and feature, one hook per compare-and-set transition. These bounds hold with
   no limiter at all.

## Decisions

- **The kit parses no IP header and trusts no IP.** Only the host knows which header its edge sets
  and which hops to trust. _Rejected:_ kit-side IP presets (Vercel, Cloudflare, Fly): a preset that
  does not match the host's topology either trusts a spoofable hop or puts everyone in one bucket,
  and the kit cannot tell which.
- **The kit's own bounds key on the resource, not the caller.** Idempotency per email, per user and
  feature, and per transition holds without shared storage. _Rejected:_ no rules at all: the
  per-IP rule is still the right tool against many distinct addresses from one client and against
  `status` load.
- **No kit-level per-email counter.** Idempotency already bounds the effect per address, and a
  counter needs the shared storage the host configures anyway. _Rejected:_ keying the rules on the
  body's email through `customRules`: Better Auth 1.7.7 still keys on `ip|path`.
- **The host is told, not blocked.** The add-on docs, the production checklist, `doctor` and a
  startup warning all say what the limiter needs. _Rejected:_ a hard startup error: it would break
  development and hosts whose edge already strips the header.
- **Challenges (captcha) belong to the host**, through Better Auth's `captcha` plugin with the
  kit's public paths in its `endpoints`. `<WaitlistForm />` sends the token in the header that
  plugin reads; the kit's own captcha providers are in the
  [provider ports](./provider-ports.md) feature.
- Reopen when Better Auth lets a rule supply its own key, when a host reports abuse that
  idempotency and the limiter did not stop, or when a second host adapter has no rule hook.

## Gotchas

- With a forwarded chain and no `trustedProxies`, the whole site shares one bucket per path: the
  `join` default of 5 per minute becomes 5 per minute for everyone.
- The default limiter storage is per-process memory. On serverless or several instances, use
  `rateLimit.storage: 'database'` or `'secondary-storage'`.
- Behind Cloudflare, set `ipAddressHeaders: ['cf-connecting-ip']`; on a Worker there is no TCP
  peer to check `trustedProxies` against.
- List pollution (many distinct addresses from one client) is bounded only by the host's limiter
  and captcha; the honeypot and idempotency do not stop it.
- Future public endpoints follow the same rule: declare a per-IP plugin rule, make the write
  idempotent on its natural key, never read headers.
- Limits on admin endpoints are Better Auth's global default; the kit adds none.
