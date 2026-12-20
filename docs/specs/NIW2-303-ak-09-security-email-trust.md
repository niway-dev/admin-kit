# NIW2-303: AK-09 Security: email trust and public endpoint hardening

> Proposed spec, awaiting Cristian's approval. Written after the work on this branch started (the audit forced fixes before the design), so every item below says whether it is already implemented on `feature/niw2-303-ak-09-security-email-trust-and-public-endpoint-hardening` or still pending.
> Path: `docs/specs/NIW2-303-ak-09-security-email-trust.md` · Linear: https://linear.app/niway/issue/NIW2-303 · PR: niway-dev/admin-kit#12 · Epic: NIW2-245 (Admin Kit v0.1) · Audit: `admin-kit-wt/_audit/findings.md` (2026-10-12, Better Auth 1.7.7)
> ADRs: [0001 email trust model](../adr/0001-email-trust-model.md) · [0002 waitlist status privacy](../adr/0002-waitlist-status-privacy.md) · [rate limiting](../features/rate-limiting.md)

## One-minute block

### Summary

The kit treated an email address as proof of identity and answered public questions about who is on the waitlist. An attacker could sign up with an invitee's address and take their approved entry (S1), pass a domain-based `autoApprove` rule (S2), and test any list of addresses against `/waitlist/status` and `join` (S3). Around that, the public endpoints had weak or absent abuse controls (S4, S6, S7, S12), and the admin side had a stale admin check (I2), raw error leakage (S10), unbounded bulk work (S9), a non-unique `position` (S8), an exposed honeypot name (I1) and a hanging `hasEarlyAccess` (I3).

This spec fixes the model, not the symptoms: **an unverified email is a claim, never an identity** (ADR-0001); **the public waitlist endpoints answer only someone who proved they own the email, and answer everyone else identically** (ADR-0002); **the kit never derives a security decision from a client IP and keys its own controls on the resource instead** ([rate limiting](../features/rate-limiting.md)). Everything else follows from those three rules plus a handful of reversible defaults recorded in the table below.

Scope is the kit's two add-ons, their core and the docs that tell hosts how to run them. The release workflow (S5, S14), the panel URL guard (S11), the production checklist (S13) and the data-model redesign (NIW2-308) are other tickets.

### Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                                                                                                                 | ADR               | Branch state |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------ |
| D1  | `HostUser` carries `emailVerified`; the waitlist links or completes an entry, and early access auto-approves, only for a verified email. `requireVerifiedEmail: false` opts out per add-on. The user `update` hook is a trigger too, so verification later completes the entry.                                                                                                           | Without it, sign-up with someone else's address is a takeover; a domain rule is a formality.                                                                                        | ADR-0001          | implemented  |
| D2  | `join` always answers `{ ok: true }`. `status` takes no email: it answers the holder of a signed `statusToken` (handed to `onJoin`, HMAC-SHA256 with the Better Auth secret, 30 days) or the signed-in user about their own verified email.                                                                                                                                               | Membership and decision of an address are private to its owner. A uniform answer removes the oracle; a token is proof of reading that inbox.                                        | ADR-0002          | implemented  |
| D3  | The kit keeps per-IP plugin rules for its public endpoints but owns no IP parsing. Hosts behind a proxy must configure `advanced.ipAddress` (`ipAddressHeaders` or `trustedProxies`) and a shared `rateLimit.storage`; the docs and the CLI `doctor` say so. No kit-level per-email counter: idempotent `join` already bounds the per-address effect to one write and one `onJoin`, ever. | Only the host knows which hop to trust; a kit that read `X-Forwarded-For` would be the spoofable part. Better Auth 1.7.7 already refuses multi-hop chains without `trustedProxies`. | [rate limiting](../features/rate-limiting.md)          | partial      |
| D4  | Early-access user endpoints get plugin rate rules like the waitlist's: `request` 10/60 s, `status` 60/60 s per IP, `rateLimit: false` to disable, both overridable.                                                                                                                                                                                                                       | Consistency (S12); the limits bound database load and hook noise, not identity.                                                                                                     | [rate limiting](../features/rate-limiting.md) (reuses) | pending      |
| D5  | `additionalFields` with `references` are refused on untrusted input (`join`, `request`) with a `400`, omitted from the public `/waitlist/fields`, and a `required` reference throws at startup. Admin `grant` and host code may set them.                                                                                                                                                 | The kit cannot check that an anonymous caller owns the organization id it sends (S7).                                                                                               | none              | implemented  |
| D6  | `GET /waitlist/fields` no longer publishes `honeypotField`; `WaitlistForm` takes the name as a prop (default `website`).                                                                                                                                                                                                                                                                  | A bot that reads the trap's name skips it (I1).                                                                                                                                     | none              | implemented  |
| D7  | The default admin check is `betterAuthAdminCheck`: authoritative session (`getAuthoritativeSessionFromCtx`), `role` and `emailVerified` read from the user row on every call, `adminUserIds` honoured, `adminRoles` resolved kit option → admin plugin → `['admin']`.                                                                                                                     | A demoted admin kept access until the cookie cache expired, and `adminUserIds` was ignored (I2). Fails closed.                                                                      | none              | implemented  |
| D8  | A host action that throws reports `error: 'Action failed'` to the panel and logs the detail with the action and entry id. A handler that throws the new core `ActionError` has its message shown as is.                                                                                                                                                                                   | Raw `error.message` can carry connection strings or stack fragments (S10); the host still gets a typed way to speak to the admin.                                                   | none              | pending      |
| D9  | Bulk decide and run-action accept at most 100 ids per request (was 500), prefetch the rows in one `in` query, keep the per-row compare-and-set and the awaited hooks. The panel chunks a larger selection.                                                                                                                                                                                | 500 ids ran about 1,500 sequential queries in one request (S9); the CAS and the one-hook-per-transition guarantee must stay.                                                        | none              | pending      |
| D10 | `position` is derived on read for `status` (rank by `createdAt`, then `id`); the stored column stays, is documented as a non-unique join-order hint, and is marked for removal in NIW2-308.                                                                                                                                                                                               | Two concurrent joins got the same number (S8). A unique constraint plus retry adds contention; the column's only reader that matters is the person asking.                          | none              | pending      |
| D11 | `hasEarlyAccess` rejects after 10 s with an error that names the fix (register the plugin in `betterAuth({ plugins })`) instead of waiting forever.                                                                                                                                                                                                                                       | A promise that never settles is a hang in a request handler (I3).                                                                                                                   | none              | pending      |
| D12 | At startup, the waitlist logs one warning when `emailAndPassword.enabled` is on, `emailVerification.sendVerificationEmail` is not configured and `requireVerifiedEmail` is on; early access does the same only when `autoApprove` is set.                                                                                                                                                 | With D1 such a host's entries never complete and the host would not know why. A warning, not an error: OAuth-only hosts are fine.                                                   | ADR-0001 (reuses) | pending      |
| D13 | `onJoin` mail is documented as a double opt-in: a fixed template, one message per address ever, nothing from `additionalFields` or `source` in the body, the `statusToken` link as the proof. The kit adds no mailer and no resend endpoint.                                                                                                                                              | `join` is public: whatever `onJoin` sends, a stranger can aim at any address (S6). Idempotency already caps it at one message per address.                                          | ADR-0002 (reuses) | docs done    |
| D14 | This ticket lands as one breaking release (`BREAKING CHANGE` footer) with the migration notes below. Pre-1.0 bump policy is an open question (Q3).                                                                                                                                                                                                                                        | `join`/`status`/`fields` shapes, the client `status` signature, `WaitlistForm.onJoined` and the default linking behaviour all change for hosts.                                     | none              | pending      |

### Open questions

1. **[rate limiting](../features/rate-limiting.md) as a separate record, or folded into the spec?** It is reusable (every future public endpoint will face the same question), which argues for an ADR; the owner's prompt named two likely ADRs, not three.
2. **A "resend my link" endpoint?** Someone who lost the `onJoin` mail and has no account cannot check their status. A resend endpoint must answer uniformly and needs a per-address send counter the kit does not have. Recommendation: no, in v0.x; the signed-in path covers them once they have an account.
3. **How to land a breaking change before 1.0.** `release-please-config.json` has no `bump-minor-pre-major` / `bump-patch-for-minor-pre-major`, so a `BREAKING CHANGE` footer would publish `1.0.0` from `0.0.0`. Either set those options (touches NIW2-305) or ship this as `feat:` with the migration notes in the changelog body.
4. **Early-access defaults (D4):** 10 requests/min and 60 status reads/min per IP are guesses from the waitlist's 5 and 30 and the fact that a session is required. Any objection to the numbers?
5. **`position` (D10):** derive on read now, or leave the column as is until NIW2-308 removes it and only fix the docs? Derive-on-read costs one `count` per `status` call.
6. **D12 warning versus hard error.** A hard error would stop an email/password host without verification from booting with a waitlist that can never complete; a warning lets an OAuth-plus-password host decide. Recommendation: warning.
7. **Bulk cap (D9):** 100 ids plus panel chunking, or keep 500 and only batch the reads? 100 keeps one request under about 200 queries with awaited hooks.

### Out of scope

- The release workflow and supply chain (S5, S14, I4, I5): NIW2-305.
- `logoUrl`/`backHref`/`signInHref` scheme check (S11) and the docs production checklist (S13, `trustedOrigins`, cookies, CSP): NIW2-306. This spec adds items to that checklist (proxy headers, shared rate-limit storage) but the page lives there.
- Indexes, Prisma relations, FK defaults, stats grouping (NIW2-304) and the table prefix, subject reference, audit log and outbox (NIW2-308). The `position` column's removal is NIW2-308's.
- CAPTCHA integration. The docs point hosts at Better Auth's `captcha` plugin with `/waitlist/join` in its `endpoints`; the kit ships no challenge.
- Any change to the admin panel beyond chunking bulk requests and rendering the generic action error.
- A mailer, a queue, a resend endpoint (Q2), or hook retries.

## Problem

The audit (`_audit/findings.md`) reproduced three medium findings on Better Auth 1.7.7 and listed the low and informational ones this ticket owns: S1–S4, S6–S10, S12, I1–I3. The common root is that the kit trusted two things it had no right to trust: the email string on a fresh account, and the client-supplied shape of a public request (its IP header, its `additionalFields`, its knowledge of the honeypot's name). The panel-facing issues (S9, S10, I2, I3) are hygiene with real consequences: a demoted admin keeps the panel, a 500-id bulk ties up a worker, a host error string reaches a browser.

## Findings and their state on this branch

The branch has six commits over the NIW2-301 base; the last one is a work-in-progress snapshot that was never run through `bun run verify`. The states below are from reading the diffs and the test names, not from a green run on the tip.

| Finding | Attack or defect                                                                                         | Fix                                                                                                        | State                                                                                                                                           | Commit                    |
| ------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| S1      | Unverified sign-up with an invitee's address completes their approved entry and binds it to the attacker | D1: verified-only link/complete; `update.after` trigger; `requireVerifiedEmail`                            | implemented, tested (`does not let an unverified sign-up take an approved entry`, `completes the entry when the verification link is followed`) | `0f46a76`                 |
| S2      | `autoApprove: ({ user }) => user.email.endsWith('@niway.dev')` passes for an unverified sign-up          | D1: rule not called for unverified users; `user.emailVerified` in the payload; docs example fixed          | implemented, tested                                                                                                                             | `3598ff4`                 |
| S3      | `/waitlist/status?email=` answers 200/404; `join` returns `alreadyJoined` and position                   | D2: uniform `join`, token or session `status`, `onJoin` gets `statusToken`                                 | implemented, tested (`does not answer status for an email`, `answers join the same for a new, a known and a decided email`)                     | `a4cb116`                 |
| S4      | IP-keyed limit, bypassed by rotating `X-Forwarded-For`, opt-in, in-memory                                | D3: keep plugin rules; document `advanced.ipAddress` and shared storage; `doctor` check; no kit IP parsing | partial: rules exist and are tested; docs mention proxies in one line; checklist items and `doctor` pending                                     | NIW2-247 (rules), pending |
| S6      | `onJoin` mail hook is a spam relay                                                                       | D13: double opt-in guidance, `statusToken` as the proof, idempotent `onJoin`                               | docs written ("Sending mail from `onJoin` safely"); nothing more to implement                                                                   | `a4cb116`                 |
| S7      | Public `join` accepts any value for a `references` field                                                 | D5: `untrustedFieldsShape`, `untrustedInputFields`, `assertNoRequiredReferences`                           | implemented in the WIP commit with tests in both add-ons; not verified as a whole                                                               | `8c882bc`                 |
| S8      | `position` duplicates under concurrency                                                                  | D10: derive on read                                                                                        | pending                                                                                                                                         |                           |
| S9      | Bulk of 500 ids runs ~1,500 sequential queries                                                           | D9: cap 100, prefetch with `in`, panel chunking                                                            | pending                                                                                                                                         |                           |
| S10     | `runAction` returns raw `error.message`                                                                  | D8: generic message, `ActionError` passthrough                                                             | pending (the WIP commit message names it; the diff does not touch it)                                                                           |                           |
| S12     | No rate rules on early-access endpoints                                                                  | D4                                                                                                         | pending (same: named in the WIP message, absent from the diff)                                                                                  |                           |
| I1      | `/waitlist/fields` publishes the honeypot name                                                           | D6                                                                                                         | implemented, tested                                                                                                                             | `06fc775`                 |
| I2      | Admin check reads `role` from the session cache and ignores `adminUserIds`                               | D7                                                                                                         | implemented, tested (`reads the role fresh, so a demoted admin loses access despite the cookie cache`, `honours ... adminUserIds`)              | `ab0d6cb`                 |
| I3      | `hasEarlyAccess` never settles when the plugin is not registered                                         | D11                                                                                                        | pending                                                                                                                                         |                           |
| D12     | (new) host without email verification never completes an entry and gets no signal                        | startup warning                                                                                            | pending                                                                                                                                         |                           |

Also on the branch and relevant to hosts: `HostAdapter` gained `secret(ctx)` and `getUser(ctx, { authoritative })`; `Filter` gained `lt`/`lte`/`gt`/`gte` (needed by D10); `core/token.ts` (sign/verify, Web Crypto only) is exported from `@admin-kit/core`.

## Design

### Email trust (D1, D12; ADR-0001)

`HostUser.emailVerified` is read from the user row, never from the session's cached copy. In Better Auth 1.7.7 the flag is set by `verifyEmail` (`api/routes/email-verification.mjs`), by OAuth sign-up when the provider reports a verified email (`oauth2/link-account.mjs`), and by the `change-email-verification` flow; it is not reset by an unverified change with `user.changeEmail.updateEmailWithoutVerification`. Each of those writes runs `databaseHooks.user.update.after`, which is why the waitlist registers the same `linkUser` on `create.after` and `update.after`: the entry completes at the moment the email becomes verified, whichever route did it.

Rules, per add-on:

- Waitlist `userSignedUp(user)`: return early unless `user.emailVerified === true` (or `requireVerifiedEmail: false`). Then the existing logic: an `approved` entry with that email completes (compare-and-set on `status in ['approved']`), fires `onComplete` once, stores `userId`; any other entry is linked (`userId` set when null) without a status change.
- Early access `shouldAutoApprove(user, feature)`: `false` when `autoApprove` is unset; `false` without calling the rule when the email is unverified (or `requireVerifiedEmail: false`); otherwise `autoApprove === true` or the rule's boolean; a throwing rule logs and fails closed. The rule receives `user.emailVerified` so a host that opts out can still write `user.emailVerified && ...`.
- `update.after` fires on every user update. With `requireVerifiedEmail: false` that means one `findOne` per user update even for a name change. Accepted; the entry lookup is by the unique `email` index.
- D12 warning text (pending): `admin-kit: emailAndPassword is enabled without emailVerification.sendVerificationEmail; waitlist entries of password users will never complete. Configure email verification or set requireVerifiedEmail: false.` Emitted once from `init`, through the host logger.

What this does not protect against: a host that trusts an OAuth provider which reports `emailVerified: true` for addresses it never verified. That is the host's `trustedProviders` decision. Nor does it protect a host that sets `requireVerifiedEmail: false`; the docs say when that is acceptable (every account's email trusted some other way, for example an internal IdP).

### Waitlist status privacy (D2, D13; ADR-0002)

`join` answers `{ ok: true }` for a new email, a known email in any status, and a honeypot hit, with the same validation path first (zod on the body) so the only observable difference is the database round trips. `status` has two proofs:

- `?token=`: `verifyToken(secret, 'admin-kit:waitlist-status:v1', token)` yields `{ entryId, email }`; the entry is loaded by id and its stored email must equal the claim (a renamed entry stops answering). Invalid, tampered, other-purpose or expired tokens are one `400 INVALID_STATUS_TOKEN`. The purpose string is part of the HMAC key, so a token minted for another kit purpose never verifies here.
- Session: without a token, the signed-in user's own email is looked up, `403 EMAIL_NOT_VERIFIED` when unverified (unless opted out), `401` without a session.
- Both answer `{ email, status, position }` or `404 NOT_ON_WAITLIST`. The 404 is safe: the caller already proved ownership of that address.

The token is a bearer credential for a read-only view of one entry. It is not single-use (a person may open their link many times), not stored (nothing to revoke except by deleting the entry or rotating `BETTER_AUTH_SECRET`), and not secret in content (base64url JSON; the email is readable). The docs tell hosts: the link belongs in the mail only, the status page should send no `Referer` to third parties, and `statusTokenExpiresIn` shortens the window.

D13 is documentation plus the token: the kit does not send mail and will not add a resend endpoint in this ticket (Q2).

### Rate limiting and IP (D3, D4; [rate limiting](../features/rate-limiting.md))

How Better Auth 1.7.7 resolves the client IP (`@better-auth/core/dist/utils/ip.mjs`): it walks `advanced.ipAddress.ipAddressHeaders` (default `['x-forwarded-for']`); a header with a single value is trusted as is; a comma-separated chain is trusted only when `trustedProxies` is set, in which case it is walked right to left to the first untrusted hop; otherwise the chain yields `null`. With `null` in production the limiter logs one warning and keys every request on a shared `no-trusted-ip|<path>` bucket. In development and test the limiter is off unless `rateLimit.enabled: true`, and an unresolved IP becomes `127.0.0.1`.

Consequences for the kit's defaults, which the docs must state plainly:

- Origin reachable directly, no proxy: a client sets a single-value `X-Forwarded-For` and is trusted. Rotating it bypasses the per-IP limit. That is the audit's 8/8. Fix: the host's edge must strip or overwrite the header, or the host sets `ipAddressHeaders` to a header only its edge sets (`cf-connecting-ip`, `x-real-ip`, `fly-client-ip`).
- Behind a proxy that appends to the chain, without `trustedProxies`: every request falls into one bucket. For `/waitlist/join` at 5 per minute, the whole site shares five joins a minute. This is a self-inflicted outage, not an attack; the host must set `trustedProxies` or a single-value header.
- Default `storage: 'memory'` is per process. Serverless or multi-instance hosts need `storage: 'database'` or `'secondary-storage'`.
- `join` is idempotent per normalized email and fires `onJoin` only when the row is created, so per address the worst case is one row and one mail, regardless of IP. That is why the kit adds no per-email counter: there is nothing left for it to bound, and a counter would need the same shared storage the host already has to configure.

D4 mirrors the waitlist's option shape on early access: `rateLimit?: false | { request?: Partial<{ window; max }>; status?: Partial<{ window; max }> }`, defaults `request: { window: 60, max: 10 }`, `status: { window: 60, max: 60 }`, exposed as plugin `rateLimit` rules with exact-path matchers. Admin endpoints inherit Better Auth's global rule (100 per 10 s in production).

The CLI `doctor` (NIW2-307) should gain a check: in production config, `rateLimit.enabled !== false`, `advanced.ipAddress.ipAddressHeaders` or `trustedProxies` set when the app is behind a proxy, and `rateLimit.storage !== 'memory'` on serverless targets. This spec records the requirement; the CLI ticket implements it.

### Untrusted input (D5, D6)

`untrustedInputFields(fields)` drops every field with `references`; `untrustedFieldsShape(fields)` is the zod shape for an untrusted body: the allowed fields' validators plus `z.never().optional()` for each reference field, so sending one is a `400` with a message naming the field. `describeFields(untrustedInputFields(...))` feeds `/waitlist/fields`; the admin `/config` keeps every field so the panel still lists the column. `assertNoRequiredReferences` throws at plugin construction, because a required field untrusted input may not fill could never be satisfied.

The honeypot name is a shared constant between backend option and `WaitlistForm` prop; a mismatch means the form sends an unknown key, which zod's strict object rejects with a `400`. The docs say to pass the same name on both sides.

### Admin check (D7)

`requireAdmin` calls `getUser(ctx, { authoritative: true })`, which on Better Auth is `getAuthoritativeSessionFromCtx` (re-reads the server-side session store in stateful mode, bypassing the cookie cache) followed by a `findOne` on `user` for `role` and `emailVerified`. Cost: one extra read per admin request; admin traffic is small. `betterAuthAdminCheck(adminRoles?)` reads the `admin` plugin's options from `ctx.options.plugins` (`adminUserIds`, `adminRoles` as string or array); resolution order kit `adminRoles` → plugin `adminRoles` → `['admin']`; a missing role column is "not an admin". `isAdmin` still replaces the whole rule.

### Action errors (D8, pending)

Core exports `class ActionError extends Error` documented as "the message is shown to the admin". `runAction` in both services:

```ts
catch (error) {
  host.logger(ctx).error(`admin-kit: action ${actionId} failed`, { entryId: id, error })
  results.push({ id, ok: false, error: error instanceof ActionError ? error.message : 'Action failed' })
}
```

`'Entry not found'` stays as is (it carries nothing of the host's). The panel already renders `results[].error` in a toast; no panel change.

### Bulk work (D9, pending)

`MAX_IDS` 500 → 100 in both plugins. `decide(ids)` and `runAction(ids)` first `findMany({ where: [{ field: 'id', operator: 'in', value: unique }] })`, compute `notFound` from the difference, then per found row keep: compare-and-set `updateWhere([id, status in from], patch)`, re-read, fire the hook, await it. Hooks stay sequential on purpose (ordering and backpressure on the host's mailer); a host that wants concurrency queues inside its hook. The panel splits a selection into chunks of 100, runs them sequentially, and merges `updated`/`skipped`/`notFound` (or `results`) before the toast.

### Position (D10, pending)

`status` answers `position = count(where createdAt < entry.createdAt) + 1`, ties by `id` not needed for the person reading it (two people joining in the same millisecond see the same place; that is acceptable and documented). The stored `position` keeps being written as `max + 1` for the panel's default sort and is documented as non-unique. NIW2-308 decides whether to drop the column; this spec only stops promising what it never delivered.

### `hasEarlyAccess` (D11, pending)

The `authContext` promise races a 10-second timer. On timeout it rejects with `Error('admin-kit: earlyAccess plugin is not registered in betterAuth({ plugins }), so hasEarlyAccess cannot reach the database')`. Once `init` ran, the timer is cleared and later calls never wait. No option; 10 s is far above any boot and far below a hung request handler's patience.

## Host-facing changes and migration

All hosts are on `0.0.0` (nothing released yet, `.release-please-manifest.json`), the playground and `examples/tanstack-start` are the only consumers, and both are updated on this branch. The notes exist for the changelog and for the first external host.

Breaking (implemented):

- `POST /waitlist/join` answers `{ ok: true }`; `status`, `position` and `alreadyJoined` are gone. `WaitlistForm.onJoined` takes no argument; the i18n key `form.alreadyJoined` is removed and `form.joined` has no `{position}`.
- `GET /waitlist/status` no longer accepts `?email=`. Client: `authClient.waitlist.status({ query: { token } })` or signed in with no query. Server: `auth.api.waitlistStatus({ query: { token } })`.
- `GET /waitlist/fields` no longer returns `honeypotField`. Pass `<WaitlistForm honeypotField="..." />` if you renamed it.
- Entries of email/password users are linked and completed only after email verification. Configure `emailVerification.sendVerificationEmail` (and typically `sendOnSignUp: true`), or set `requireVerifiedEmail: false` if every account's email is trusted some other way. Expect a startup warning (D12) once it lands.
- `autoApprove` is not consulted for unverified users; `autoApprove: true` waits for verification too. Same opt-out.
- Reference `additionalFields` are refused on `join` and `request` (`400`), and a `required` reference throws at startup. Set them from `grant` or your own code.
- Default admin check changed: `adminUserIds` now grants access; a role not in `adminRoles` no longer does even with permissions; one extra read per admin request.
- Internal: `HostAdapter` requires `secret()` and accepts `getUser(ctx, { authoritative })`. Only `betterAuthHost` implements the interface today.

Additive (implemented): `onJoin` payload gains `statusToken`; `WaitlistOptions.requireVerifiedEmail`, `statusTokenExpiresIn`; `EarlyAccessOptions.requireVerifiedEmail`; `user.emailVerified` in `autoApprove`; `Filter` comparison operators; `signToken`/`verifyToken` exports.

Breaking (pending): `ActionResult.results[].error` becomes `'Action failed'` unless the handler threw `ActionError`; bulk endpoints reject more than 100 ids (`400`); `hasEarlyAccess` can reject with a registration error; new `429`s on `/early-access/request` and `/early-access/status`; `status.position` becomes a computed rank.

Release mechanics (D14, Q3): the squash commit carries a `BREAKING CHANGE:` footer listing the bullets above, or, if the owner prefers to stay pre-1.0 without touching release-please, a `feat:` subject with the same text in the body.

## Testing: failures this change must survive

Each line is one owner test. Those marked (exists) are on the branch by that name or an equivalent; the rest are new.

Email trust:

1. Unverified sign-up with an approved invitee's email leaves the entry `approved`, `userId` null, no `onComplete` (exists).
2. The verification link completes it, links the user and fires `onComplete` exactly once; a second `update.after` (name change) fires nothing (exists for the first half; add the second).
3. OAuth sign-up that arrives `emailVerified: true` completes at `create.after` (new: simulate with `internalAdapter.createUser({ emailVerified: true })`).
4. Verified change-email to an invitee's address completes that entry; an unverified change with `updateEmailWithoutVerification` does not (new).
5. `requireVerifiedEmail: false` restores sign-up-time linking (exists).
6. `autoApprove: true` and a domain rule both leave an unverified user `pending` and never call the rule; a verified user is approved and the rule sees `emailVerified: true` (exists).
7. Host with `emailAndPassword` and no `sendVerificationEmail` logs the D12 warning once; an OAuth-only host does not (new).

Enumeration:

8. `join` for a new, a pending, an approved, a rejected, a completed email and a honeypot hit returns byte-identical bodies and the same status code (exists for three cases; extend to all six).
9. `status?email=` is ignored: a known and an unknown address both get the same `401` with the same body, never a 200/404 (exists).
10. Token for entry A does not answer entry B; a token with a tampered payload, a wrong purpose, an expired `exp`, a non-base64url signature and a three-segment string are all `400 INVALID_STATUS_TOKEN` (exists partially; add tamper and purpose cases).
11. Signed-in unverified user gets `403`; verified user gets their own entry; a verified user with no entry gets `404`; no session is `401` (exists partially).
12. Rotating `BETTER_AUTH_SECRET` invalidates existing tokens (new).

Rate limiting and proxies:

13. With the limiter enabled and a single-value `x-forwarded-for`, the 4th join in a window is `429` and another IP is `200` (exists).
14. Two-hop `x-forwarded-for` without `trustedProxies` collapses into the shared bucket (assert the `no-trusted-ip` warning or the 429 after the global max); with `trustedProxies` the client hop is keyed (new; this documents Better Auth's behaviour so a version bump that changes it fails a test).
15. `ipAddressHeaders: ['cf-connecting-ip']` ignores `x-forwarded-for` (new).
16. Early-access `request` 11th call in a window is `429`; `status` 61st; `rateLimit: false` removes both rules (new).
17. The same email joining 50 times creates one row and fires `onJoin` once (exists as idempotency; keep).

Untrusted input:

18. `join` and `request` with a reference field are `400` and store nothing; `/waitlist/fields` omits it; `/waitlist/config` lists it; admin `grant` sets it; a `required` reference throws at startup (exists in the WIP commit; verify on a green run).
19. `/waitlist/fields` body has no `honeypotField`; a form with a renamed trap sends the renamed key and a filled trap still looks like success (exists).

Admin and panel:

20. Demoted admin with `session.cookieCache` on is `403` on the next request (exists). User in `adminUserIds` without a role is an admin (exists). Admin plugin `adminRoles: 'owner,admin'` as a string is honoured (new).
21. A handler throwing `new Error('postgres://user:pw@host/db')` yields `error: 'Action failed'` and the logger received the original; `ActionError('Mailbox full')` yields `'Mailbox full'` (new).
22. 101 ids are a `400`; 100 ids with 3 unknown and 2 already decided report `notFound` 3, `skipped` 2, `updated` 95, one hook per update, and the adapter saw one `in` query for the reads (new, count adapter calls through a spy).
23. Two admins bulk-approving overlapping sets at once produce exactly one `onApprove` per entry (exists for single; add bulk).
24. Concurrent 20 joins get distinct ranks from `status` (new; replaces the "informational" caveat).
25. `hasEarlyAccess` on an unregistered plugin rejects within 10 s with the registration message; on a registered one it resolves (new, fake timers).

Breaking-change behaviour for existing hosts:

26. A host still calling `status(email)` with the old client gets a `400`, not an entry (type error at compile time; runtime test for JS hosts).
27. The example app's smoke script (`examples/tanstack-start/scripts/smoke.ts`) passes: join → approve → status by token → sign up → verify → `completed`.

## Counter-arguments recorded

- **Against verified-only linking (D1):** it makes the waitlist useless for email/password hosts that never set up verification, and Better Auth's own `requireEmailVerification` is off by default, so many hosts are in that state. Answer: an entry that anyone can complete by typing the invitee's address is worse than one that waits; the opt-out exists; D12 tells the host what happened. The strongest version of the argument is that we moved the failure from "insecure" to "silently broken", which is why D12 is a warning at boot and not a docs footnote.
- **Against the token model (D2):** a uniform `join` loses the "you are already on the list, place #7" affordance that referral-driven waitlists (GetWaitlist, Waitlist.so, Viral Loops) sell, and in those products status lookup by email is the product. Answer: those products key the lookup on an API key or a per-user hash, not a bare email, and the kit's hosts (Niway's own apps) are not selling virality. If one does, the hook gives it the token to build a referral page with. A second argument: a non-expiring, non-single-use token in a URL is weaker than OWASP's reset-token guidance. Answer: it is a read-only view of one row the person already owns; the cost of single-use would be a stored token table, which NIW2-308 may add anyway.
- **Against no kit-level IP handling (D3):** hosts will not configure `advanced.ipAddress`, and a kit that shipped `trustedProxies` presets for Vercel, Cloudflare and Fly would be safer in practice. Answer: the kit cannot know the host's topology, and a wrong preset is worse than a warning; the `doctor` check and the checklist are where presets belong if ever. The honest residual: per-IP limits on the kit's endpoints are only as good as the host's proxy config, and the kit's defaults can make a misconfigured host share one bucket. We accept that over parsing headers ourselves.
- **Against the bulk cap (D9):** 100 is arbitrary and the panel now needs chunking logic that can half-succeed. Answer: the alternative (keep 500, batch reads, still await 500 hooks) keeps a single request at hundreds of sequential hook calls; the panel already handles partial results (`skipped`, `notFound`).

## State of the art and sources

- **Better Auth 1.7.7** (read from `node_modules`): `@better-auth/core/dist/utils/ip.mjs` (single-value header trust, `trustedProxies` right-to-left walk, dev/test localhost fallback), `better-auth/dist/api/rate-limiter/index.mjs` (`no-trusted-ip` shared key and warning, plugin `rateLimit` rules before `customRules`, atomic `consume`), `context/create-context.mjs` (`enabled ?? isProduction`, window 10, max 100), `types/init-options.d.mts` (`advanced.ipAddress.{ipAddressHeaders,trustedProxies,ipv6Subnet,disableIpTracking}`, `rateLimit.{storage,customRules,customStorage}`, `emailAndPassword.requireEmailVerification`, `emailVerification.{sendOnSignUp,sendOnSignIn,autoSignInAfterVerification,expiresIn}`, `user.changeEmail.updateEmailWithoutVerification`, `session.cookieCache`), `plugins/admin/types.d.mts` (`adminUserIds`, `adminRoles: string | string[]`), `api/routes/session.mjs` (`getAuthoritativeSessionFromCtx`), `api/routes/update-user.mjs` and `email-verification.mjs` (change-email and verify flows), `plugins/captcha` (`endpoints`, defaults `/sign-up/email`, `/sign-in/email`, `/request-password-reset`).
- Better Auth docs, rate limiting: https://www.better-auth.com/docs/concepts/rate-limit (fetched 2026-10-12): `ipAddressHeaders`, `trustedProxies`, IPv6 /64, memory default "may not be suitable for serverless", `database` / `secondary-storage` / `customStorage` with atomic `consume`.
- Better Auth docs, security reference: https://www.better-auth.com/docs/reference/security (fetched): sign-up returns the same `200` for a registered email when `requireEmailVerification` is on, with simulated hashing against timing; `trustedProxyHeaders` warning.
- Better Auth docs, email: https://www.better-auth.com/docs/concepts/email and users/accounts: https://www.better-auth.com/docs/concepts/users-accounts (fetched): verification goes to the new address on change-email; `sendChangeEmailConfirmation` for the current one.
- OWASP WSTG 4.2, account enumeration: https://wstg.owasp.org/v4.2/4-Web_Application_Security_Testing/03-Identity_Management_Testing/04-Testing_for_Account_Enumeration_and_Guessable_User_Account/ (fetched): "consistent generic error messages", same message and length, status codes and URL parameters as leaks, external calls (mail) as a timing leak.
- OWASP Forgot Password Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html (fetched): consistent message and time for existing and non-existing accounts, per-account rate limiting and CAPTCHA, tokens "single use and expire after an appropriate period". Our status token deliberately departs from single-use; see ADR-0002.
- Clerk waitlist custom flow: https://clerk.com/docs/react/guides/development/custom-flows/authentication/waitlist (fetched): the form takes only an email, success shows "We'll notify you when you're approved", no position, no already-joined state; backend listing needs the secret key.
- GetWaitlist status API: https://waitlist.notion.site/x-Querying-User-Information-09f86bbcca0a4af6be572694a7490300 (search result, not fetched in full): status by email requires the `api_key`, returns priority and referral data; a server-side call, not a public oracle.
- X-Forwarded-For trust: https://www.stackhawk.com/blog/do-you-trust-your-x-forwarded-for-header/ and django-allauth `ALLAUTH_TRUSTED_CLIENT_IP_HEADER` https://docs.allauth.org/en/dev/common/rate_limits.html (search results): trust only headers set by a proxy you control, never the leftmost token; CVE-2025-59152 (Litestar) as the same bug class.
- Double opt-in and form abuse: AWS re:Post "Best practices to prevent email subscription form abuse" https://www.repost.aws/articles/ARcQyJBUbPTYeA63j5g_9usw/best-practices-to-prevent-email-subscription-form-abuse and Loops https://loops.so/glossary/double-opt-in (search results): confirmation link as the proof, unique expiring links, CAPTCHA and per-IP limits as complements.
- Owner's hub: `general-knowledge/architecture/security-hardening.md` (authorization at the query level, generic client messages with server-side logs) and `api/centralized-auth-service.md` (never put counters or rate limits in eventually consistent storage) — both applied, not duplicated.
- From memory, unverified: Vercel's and Supabase's waitlist examples also answer joins uniformly; Rails `has_secure_token` and Django's `PasswordResetTokenGenerator` as the two common shapes (stored random vs. signed stateless) behind ADR-0002's choice of a signed token.

## Dependencies and follow-ups

- NIW2-306 (docs): add proxy headers, shared rate-limit storage and the captcha plugin to the production checklist; link this spec.
- NIW2-307 (CLI): `doctor` checks from the rate-limiting section.
- NIW2-305 (release): decide Q3 before this PR merges.
- NIW2-308 (data model): `position` column removal; a stored token table if single-use status links are ever wanted.

## Change log

| Date       | Change                                                                                                     | Approved by |
| ---------- | ---------------------------------------------------------------------------------------------------------- | ----------- |
| 2026-10-12 | Proposed. Written against branch tip `8c882bc`; states per finding reflect that tip, not a green `verify`. | pending     |
