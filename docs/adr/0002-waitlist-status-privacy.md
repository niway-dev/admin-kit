# ADR 0002: Public waitlist endpoints answer only a proven owner, and answer everyone else identically

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `packages/waitlist/src/service.ts` (`join`, `status`, `STATUS_TOKEN_PURPOSE`), `packages/waitlist/src/plugin.ts` (`/waitlist/status` query), `packages/core/src/token.ts` (`signToken`, `verifyToken`), `packages/ui/src/components/waitlist-form.tsx`. Commit `a4cb116` on the NIW2-303 branch.

## Context

Two public endpoints described the list. `GET /waitlist/status?email=` answered `200 { status, position }` for a known address and `404` otherwise; `POST /waitlist/join` answered `{ status, position, alreadyJoined: true }` for a known address. Anyone could run a list of addresses through either and learn who joined, who was approved and who was rejected (audit S3, reproduced). Combined with S1 the approved list was also the target list.

Whether an address is on a product's waitlist, and what was decided about it, is information about a person. OWASP's enumeration guidance is consistent messages, lengths and codes regardless of existence; Better Auth itself returns the same `200` to a duplicate sign-up when verification is on. Comparable products split: Clerk's waitlist form shows "we'll notify you" and nothing about position or prior membership, while referral-driven waitlist products expose rank and referral counts as the product, behind an API key or a per-user hash, never a bare email.

A person does legitimately want to know their own status. The kit has no mailer, so the proof of ownership has to be something the host can send and the kit can verify without storing anything.

## Decision

1. **`join` answers `{ ok: true }`** for a new address, a known address in any status, and a honeypot hit, after the same validation path. The form shows one neutral confirmation.
2. **`status` takes no email.** It accepts one of two proofs of ownership:
   - a **status token**: `signToken(secret, 'admin-kit:waitlist-status:v1', { entryId, email }, statusTokenExpiresIn)`, HMAC-SHA256 over a base64url JSON payload with `exp`, keyed by the host's Better Auth secret with the purpose string folded into the key. Default lifetime 30 days. The token is handed to the host's `onJoin` hook and nowhere else; the host mails it. Verification loads the entry by `entryId` and requires the stored email to equal the claim.
   - the **signed-in user**, about their own email, only once that email is verified (ADR-0001), `403` before.
3. Any failure to prove ownership is a `400 INVALID_STATUS_TOKEN` (token path) or `401`/`403` (session path). The `404 NOT_ON_WAITLIST` is reachable only after proof, so it reveals nothing to a stranger.
4. The token is a bearer, read-only credential: reusable, stateless, not revocable individually (deleting the entry or rotating the secret invalidates it), and its payload is readable. Hosts are told to put it in the mail only, keep the status page free of third-party `Referer` leaks, and shorten `statusTokenExpiresIn` if they want.
5. `onJoin` fires once per address ever (idempotent create), which is what lets the host send a double opt-in mail from it without becoming a relay: a fixed template, the token link as the only variable, nothing from `additionalFields` or `source` in the body.

## Alternatives rejected

- **Uniform `join`, keep `status?email=` but rate-limit it harder.** Gives up nothing visible and fixes nothing: an oracle at 30 queries a minute is still an oracle, and the IP key is only as good as the host's proxy config ([rate limiting](../features/rate-limiting.md)).
- **Signed-in only, no token.** Gives up the anonymous person's ability to check without creating an account, which for a waitlist is most people most of the time.
- **A stored random token** (a `token` column or table, single-use or revocable). Gives up statelessness and needs a schema change the data-model ticket (NIW2-308) has not made; the read-only nature of the view makes single-use a weak gain. Reopen condition below.
- **Keep `alreadyJoined` and position in the `join` answer for the referral use case.** Gives up privacy for a growth feature none of the kit's hosts has asked for; a host that wants it can build a referral page from the token in `onJoin`.
- **Hash the email into the token instead of carrying it** so the payload is opaque. Gives up the entry-email consistency check for little: the holder already knows their own address, and the token is not meant to be shared.

## Consequences

- Breaking for consumers of the old shapes: the join result, the client `status(email)` signature, `WaitlistForm.onJoined`'s argument and two i18n keys. The spec's migration notes list them.
- The kit gains a signing primitive (`core/token.ts`, Web Crypto only) that other features can reuse with a different purpose string; the host adapter gains `secret(ctx)`.
- Rotating `BETTER_AUTH_SECRET` logs everyone out of Better Auth and also invalidates every status link in flight; the docs say so.
- A person who lost the mail and has no account has no way to re-request the link. The spec's open question 2 records the "resend" idea and why it is not in v0.x (it reintroduces a per-address send path that needs a counter and a uniform answer).
- The token in a URL lands in browser history and server logs on the host's side. Accepted for a read-only view with a bounded lifetime.

## Non-goals

- Hiding the list from admins or from the host's own code.
- Protecting the token from the person it was mailed to (sharing it is their choice).
- Preventing list pollution (an attacker inserting many unrelated addresses); that is the honeypot, the host's rate limits and a captcha ([rate limiting](../features/rate-limiting.md) and the production checklist).
- Any timing-equalization beyond sharing the validation path; the remaining difference is one database round trip, acceptable for this surface.

## Reopen when

- A host needs single-use or individually revocable status links, or a resend flow; a stored token (NIW2-308 could add an `ak_token` table) then replaces the stateless one, and this ADR is amended.
- A host asks for a public position or referral count as a product feature; the decision then needs an explicit opt-in surface rather than a silent return to the old shape.
- Better Auth ships a first-party signed-token or magic-link primitive for plugins that makes `core/token.ts` redundant.
