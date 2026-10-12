# ADR 0003: The kit never derives a security decision from a client IP; it keys its own controls on the resource and leaves IP resolution to the host

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `packages/waitlist/src/plugin.ts` (plugin `rateLimit` rules for `/waitlist/join` and `/waitlist/status`), `packages/waitlist/src/service.ts` (idempotent `join`). Early-access rules (spec D4), the production-checklist items and the CLI `doctor` check are pending.

## Context

The waitlist declares per-IP rate rules through Better Auth's plugin `rateLimit` hook (`join` 5 per 60 s, `status` 30 per 60 s). The audit (S4) showed three weaknesses: the rules only run when the host's limiter is enabled (off in development, on in production by default); they are keyed on an IP that Better Auth reads from `x-forwarded-for`, so a client that can set that header rotates it and bypasses the rule (8 of 8 requests passed); and the default storage is per-process memory, useless on serverless. S12 added that early access had no rules at all. The audit recommended a per-email limit inside the kit and "never trust forwarded headers alone".

How Better Auth 1.7.7 resolves the IP (`@better-auth/core/dist/utils/ip.mjs`): it walks `advanced.ipAddress.ipAddressHeaders` (default `['x-forwarded-for']`); a single-value header is trusted; a comma-separated chain is trusted only with `advanced.ipAddress.trustedProxies`, walked right to left to the first untrusted hop; otherwise the IP is `null`, the limiter logs one warning and keys every request on a shared `no-trusted-ip|<path>` bucket. Only the host knows its topology: which header its edge sets, which hops to trust, whether clients can reach the origin directly. Industry guidance (OWASP, django-allauth's `ALLAUTH_TRUSTED_CLIENT_IP_HEADER`, the Litestar CVE-2025-59152 class of bugs) is the same: trust only a header your own proxy sets, never the leftmost token.

Meanwhile the kit's public write is already idempotent per normalized email: a repeated `join` costs one indexed read, writes nothing and fires no hook. The per-address blast radius is one row and one `onJoin`, ever, whatever the IP.

## Decision

1. **The kit parses no IP header and trusts no IP.** It declares per-IP rules through Better Auth's plugin hook so the host's limiter, with the host's `advanced.ipAddress` configuration, applies them. Early access gets the same shape: `request` 10 per 60 s, `status` 60 per 60 s, `rateLimit: false` to disable, both overridable.
2. **Where the kit needs a bound of its own, it keys on the resource, not the caller:** idempotent `join` per normalized email (one row, one `onJoin`), idempotent `request` per user and feature (`requestKey`), compare-and-set transitions (one hook per transition). These hold with no limiter, no proxy config and no shared storage.
3. **No kit-level per-email counter.** Idempotency already bounds the effect per address; a counter would need the shared storage the host must configure anyway and would duplicate the limiter.
4. **The host is told, in three places, what its limiter needs:** the add-on docs' anti-abuse section, the production checklist (NIW2-306) and a CLI `doctor` check (NIW2-307): enable the limiter outside development, set `ipAddressHeaders` to a header only the edge sets or `trustedProxies` to the actual proxy addresses, and use `rateLimit.storage: 'database'` or `'secondary-storage'` on serverless or multi-instance deployments. The docs also state the failure mode of not doing it: with a forwarded chain and no `trustedProxies`, the whole site shares one bucket per path, so the kit's `join` default of 5 per minute becomes 5 per minute for everyone.
5. Challenges (captcha) are the host's: the docs point at Better Auth's `captcha` plugin with `/waitlist/join` added to its `endpoints`.

## Alternatives rejected

- **A kit-owned per-email counter** (the audit's recommendation). Gives up nothing on paper but needs storage: in memory it has the serverless problem, in the database it is a new table the data-model ticket has not designed, and it bounds something idempotency already bounds.
- **Kit-side IP resolution with presets** (`trustedProxies` for Vercel, Cloudflare, Fly). Gives up correctness for convenience: a preset that does not match the host's topology either trusts a spoofable hop or collapses everyone into one bucket, and the kit cannot detect which.
- **Keying the kit's rules on the email in the request body** through Better Auth's `customRules` function. Gives up nothing for `join`, but `customRules` keys are still `ip|path`; the hook has no way to change the key, so this is not available in 1.7.7.
- **No rules at all, rely on idempotency.** Gives up the bound on list pollution (many distinct addresses from one client) and on database load from `status`; the per-IP rule is the right tool for those when the host configures it.
- **A hard startup error when the limiter is disabled or `ipAddress` unset.** Gives up development ergonomics and would be wrong for hosts whose edge strips headers; a `doctor` check and a warning carry the same information without blocking boot.

## Consequences

- The kit's per-IP protection is exactly as good as the host's proxy configuration. That is stated as a feature of the boundary, not hidden: the docs and `doctor` make the host's job explicit.
- A misconfigured host (forwarded chain, no `trustedProxies`) degrades to a shared bucket, which with the kit's low `join` default is a self-inflicted outage for the join form. The docs say so, and the `doctor` check targets it.
- List pollution by distinct addresses is bounded only by the host's limiter and captcha; the kit's honeypot and idempotency do not stop it.
- Early-access users will see new `429`s above the defaults.
- Future public endpoints inherit the rule: declare a per-IP plugin rule, make the write idempotent on its natural key, never read headers.

## Non-goals

- Replacing Better Auth's limiter, its storage or its IP resolution.
- Bot detection, challenges, device fingerprinting.
- Limits on admin endpoints beyond Better Auth's global default (100 per 10 s in production).
- Per-tenant or per-organization quotas.

## Reopen when

- Better Auth lets a plugin rule supply its own key (for example a `keyFor(request)` on the rule), which would make a per-email key one line and this ADR's point 3 obsolete.
- A host reports real abuse that idempotency and the host-side limiter did not stop (for example a resend endpoint is added and needs a per-address send counter); the stored-token work in ADR-0002's reopen condition would supply the table.
- A second host adapter exists whose rate limiter has no plugin rule hook; the kit would then need its own counters and storage contract.
