# ADR 0001: An unverified email is a claim, never an identity

- **Status:** Proposed
- **Date:** 2026-10-12
- **Supersedes / Superseded by / Amends:** N/A
- **Implementation:** `packages/core/src/host.ts` (`HostUser.emailVerified`), `packages/waitlist/src/service.ts` (`userSignedUp`), `packages/waitlist/src/plugin.ts` (`create.after` and `update.after` triggers), `packages/early-access/src/service.ts` (`shouldAutoApprove`). Commits `ab0d6cb`, `0f46a76`, `3598ff4` on the NIW2-303 branch. The startup warning (spec D12) is pending.

## Context

The kit matches people to records by email: a waitlist entry is created by an anonymous `join` with an address, and later "completed" when a user account with that address appears; early access can auto-approve a request by a rule over the user's email. Both flows read the email from the new account and treated it as the person.

On Better Auth 1.7.7 an email/password sign-up creates the account immediately with `emailVerified: false`; `requireEmailVerification` is off by default and only blocks sign-in, not account creation. The audit (findings S1 and S2, reproduced) showed the consequence: anyone who knows an approved invitee's address signs up with it, the entry completes, binds to the attacker's `userId` and fires `onComplete` (the host's "send the invite" hook); and the documented `autoApprove: ({ user }) => user.email.endsWith('@niway.dev')` admits anyone who types such an address.

The host owns identity. The kit cannot verify an email itself (no mailer, no challenge), but the host records whether it did: `user.emailVerified`, set by Better Auth's verification link, by an OAuth provider that reports a verified email, and by the change-email verification flow.

## Decision

1. `HostUser` carries `emailVerified: boolean`, read from the user row on every call, never from the session's cached copy.
2. The waitlist links a user to an entry, and completes an approved one, **only when `emailVerified` is true**. It registers the same handler on Better Auth's `user.create.after` and `user.update.after` database hooks, so the entry completes at the moment the flag turns true, whichever flow did it.
3. Early access **never auto-approves an unverified user**: with `requireVerifiedEmail` on, the `autoApprove` rule is not called and `autoApprove: true` waits for an admin. The rule receives `user.emailVerified` for hosts that opt out.
4. Each add-on exposes `requireVerifiedEmail?: boolean`, default `true`. The option exists for hosts whose accounts are trusted by other means (an internal IdP, an invite-only sign-up); the docs say so and say nothing else turns it off.
5. The waitlist warns once at startup when the host enables `emailAndPassword` without `emailVerification.sendVerificationEmail` while `requireVerifiedEmail` is on, because in that configuration password users' entries can never complete (pending).

## Alternatives rejected

- **Keep sign-up-time linking and tell hosts to enable `requireEmailVerification`.** Gives up safety by default; a documented footgun is still a footgun, and the audit found the host docs themselves showing the unsafe rule.
- **Verify the email in the kit** (a kit-sent challenge on join). Gives up "the kit has no mailer" and duplicates what the host's auth already does.
- **Link at sign-up but complete only on verification.** Gives up less, but a `userId` bound to an unverified account is still a false relation (the panel would show the attacker as the invitee) and `update.after` makes linking later free.
- **Match by `userId` only, never by email** (require the person to claim their entry while signed in). Gives up the zero-friction completion that is the waitlist's point; it is still available to a host through the token path of ADR-0002.

## Consequences

- Hosts with email/password and no verification get a behaviour change: entries stay `approved` until the person verifies or the host opts out. That is the breaking change the spec's migration notes carry, and why the startup warning exists.
- One extra `findOne` on `user` per request that needs the user, and one `findOne` on the entry table per user update (the hook fires for any update, including a name change). Both hit unique indexes.
- The default admin check also benefits: `role` is read fresh, so a demoted admin loses access at once even with `session.cookieCache`.
- The kit now depends on the semantics of a host flag it does not control. A host whose OAuth `trustedProviders` accept unverified provider emails, or who sets `updateEmailWithoutVerification`, moves that trust decision onto itself; the kit honours whatever the flag says.

## Non-goals

- Deciding how the host verifies emails, which providers to trust, or whether to require verification for sign-in.
- Protecting against a host that sets `requireVerifiedEmail: false`.
- Email ownership for the anonymous `join` itself; that is ADR-0002's token.
- Any notion of identity beyond the email: phone, SSO subject, organization membership.

## Reopen when

- Better Auth changes when or how `emailVerified` is set (for example sets it on `requireEmailVerification` sign-up before the link is followed, or stops firing `user.update.after` for `updateUserByEmail`); test 2 and 3 of the spec's testing section are the tripwire.
- A second host adapter exists whose user model has no verification flag; the adapter contract would need a different proof.
- The data-model redesign (NIW2-308) replaces the email match with a typed subject reference; linking-by-email then becomes one strategy among others and this ADR is amended or superseded.
