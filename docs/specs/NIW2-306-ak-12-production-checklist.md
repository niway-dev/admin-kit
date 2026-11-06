# NIW2-306: AK-12 Production checklist docs + admin panel URL guard

> **Retroactive spec.** It documents work that was already built and is under review in PR
> niway-dev/admin-kit#11 (draft, head `0a1f1aa`). It was written after the code, from the code, the
> commit history, the PR description and the audit of 2026-10-12 (findings S11 and S13), so it
> records what was decided and shipped; it is not an approval that preceded implementation.
> Criteria the build did not meet are left unchecked below.
> Path: `docs/specs/NIW2-306-ak-12-production-checklist.md` · Linear:
> https://linear.app/niway/issue/NIW2-306 · Written: 2026-10-12 · Epic: NIW2-245 (Admin Kit v0.1) ·
> Stacked on NIW2-301 (branch
> `feature/niw2-301-ak-08-consumer-example-app-installed-from-the-packed-kit`).

## One-minute block

### Summary

Two things, one PR. **A fix:** the panel's developer-set URLs (`branding.logoUrl`, `backHref`,
`signInHref`, and the `href` of `Brand`, `Logo` and `SidebarItem`) are now checked by
`isSafeUrl` / `safeUrl` in `@admin-kit/ui`; anything but `http:`, `https:` and relative URLs is
dropped, so a `javascript:` or `data:` value can no longer reach an `href` or `src` (audit S11).
**Docs:** a new "Production checklist" page lists the host configuration a Better Auth app needs
before the waitlist, early access and the admin panel face the internet (audit S13), and
`getting-started.md` and `admin-panel.md` close the gaps the consumer example (NIW2-301) found:
tarball install, Drizzle schema keys and `drizzle-kit generate`, the TanStack Start `/api/auth/$`
route, `trustedOrigins` with the app's own port, and the stale "no early-access section" text. The
checklist is written as host configuration that is needed regardless of kit behavior; it does not
claim the kit's own fixes for email trust or status privacy, which are in NIW2-303.

### Decisions

| Decision                                                                                                                                                                       | Why                                                                                                                                                                           | ADR                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| URL guard allows only `http:`, `https:`, root-relative and relative URLs; rejects every other scheme, protocol-relative `//` and `/\`, and any whitespace or control character | An allow-list is the only rule that survives new schemes and parser quirks; browsers strip tabs and newlines inside a URL, so `java\tscript:` must be rejected before parsing | none (small, reversible guard) |
| Unsafe values are **ignored, not thrown**: the logo falls back to the app's initial, the link is not rendered                                                                  | These props are developer-set; a thrown error would take the whole admin panel down for a typo, while a silently dropped link is visible at a glance                          | none                           |
| The guard lives in `@admin-kit/ui` (`url.ts`) and is exported, applied at `AdminPanel` and again inside `Brand`, `Logo`, `SidebarItem`                                         | The primitives are used by more than the panel; checking at both layers means a future caller cannot bypass it                                                                | none                           |
| The checklist is **host configuration only** and makes no claim about kit behavior that other PRs change                                                                       | Honest about repository state: email-verification gating and status privacy are in NIW2-303, which was not merged                                                             | none                           |
| The checklist is a docs page in the "Start" sidebar group, linked from getting-started and the root README                                                                     | A reader going live reads getting-started; the checklist must be one click from it                                                                                            | none                           |
| Docs recommend `npx auth generate --output` for Drizzle hosts and show the hand-written SQLite shape as the default                                                            | The adapter finds tables by schema key, which is the trap the example hit; showing the shape makes the key names concrete                                                     | none                           |
| `early-access.md` and `waitlist.md` untouched; the S2 docs example (`autoApprove` by email domain) is left for NIW2-303                                                        | That example's fix depends on the `emailVerified` change in the same ticket                                                                                                   | none                           |

### Open questions

1. Should the production checklist also become a `doctor` check in the CLI (NIW2-250 / NIW2-307),
   at least for `trustedOrigins`, `rateLimit.enabled` and the secret?
2. Should `WaitlistForm` and `EarlyAccessButton` props that take URLs (if any are added) go through
   the same guard by rule, so it is a design-system invariant rather than a per-prop fix?
3. The getting-started page still says "The CLI is still being built"; the CLI is on `main`. Who
   rewrites that line when the stack rebases, this PR or NIW2-307?

### Out of scope

- Any backend change: email-trust fixes (S1, S2), status privacy (S3), rate limits in the kit
  (S4, S12), honeypot exposure (I1): NIW2-303.
- Data-layer changes (indexes, FK defaults, Prisma output): NIW2-304.
- Release and supply-chain hardening (S5, S14): NIW2-305. The checklist's "Supply chain" section
  addresses the host, not this repository.
- Checking URLs that come from **data** (entry fields rendered in the panel). The panel renders
  those as text, never as links; the guard covers props.
- Regenerating the docs screenshots (an AK-07 gap).

## What was built

Commits on the branch, oldest first:

| Commit    | Change                                                                      |
| --------- | --------------------------------------------------------------------------- |
| `c88b1f2` | `fix(ui)`: ignore unsafe URLs in `logoUrl`, `backHref` and `signInHref`     |
| `0a1f1aa` | `docs`: production checklist; refresh the install, panel and Drizzle guides |

12 files changed, about 440 lines added.

### URL guard (`packages/ui/src/url.ts`, `url.test.ts`)

`isSafeUrl(value: unknown): value is string`:

- not a string, or the empty string → `false`;
- any character that is whitespace, C0/C1 control (`<= 0x20`, `0x7f`–`0xa0`), or an invisible
  separator (`0x1680`, `0x180e`, `0x2000`–`0x200f`, `0x2028`–`0x202f`, `0x205f`–`0x2064`, `0x3000`,
  `0xfeff`) → `false`;
- a scheme prefix (`/^[a-z][a-z0-9+.-]*:/i`) → `true` only for `http` and `https`, case-insensitive;
- protocol-relative `//host`, `/\host`, `\\host`, or a leading backslash → `false` (browsers treat a
  backslash like a slash in special URLs);
- otherwise (root-relative `/x`, relative `x`, `./x`, `../x`, `?q`, `#h`) → `true`.

`safeUrl(value)` returns the value when it passes and `undefined` otherwise.

Applied in `AdminPanel` (`backHref`, `signInHref`, `branding.logoUrl` are passed through `safeUrl`
before any use), `Brand` (logo `src`; falls back to the initial tile), `Logo` (returns `null`) and
`SidebarItem` (renders the non-link variant when `href` fails). `url.ts` is exported from
`@admin-kit/ui`. Tests: 10 accepted values, 21 rejected values (schemes, split and prefixed
`javascript:`, control characters, `data:`, `vbscript:`, `file:`, `blob:`, protocol-relative with
slashes and backslashes, a space inside the host, the empty string), three non-string inputs, and
a panel test that a tab-split `javascript:` `backHref` and a `data:` `logoUrl` render neither a link
nor an `img`.

### Production checklist (`apps/documentation/src/content/docs/production-checklist.md`)

Ten sections, each with the Better Auth option names and a short "why it matters here":

1. Secret and base URL: `secret` (32+ random characters, per environment, never inferred),
   `baseURL` set explicitly.
2. Trusted origins: the app's own origin with scheme, host **and port**; no wildcards; `403 Invalid
origin` as the symptom.
3. Secure cookies: `advanced.useSecureCookies: true`, HTTPS only.
4. Keep the origin check on: never `advanced.disableOriginCheck` or `advanced.disableCSRFCheck`.
5. Require verified emails: `emailAndPassword.requireEmailVerification`, `emailVerification` with
   `sendOnSignUp`; why the waitlist's email matching makes this matter.
6. Rate limiting: `rateLimit.enabled` explicitly, shared storage (`database` or
   `secondary-storage`) on more than one instance, `advanced.ipAddress.ipAddressHeaders` set to the
   one header the edge controls, never trust a raw `X-Forwarded-For`, a limit at the edge too.
7. CSP and framing: a `Content-Security-Policy` with `frame-ancestors 'none'` on the admin route,
   `X-Content-Type-Options`, `Referrer-Policy`; `admin.css` needs no `unsafe-inline`; test in
   report-only first.
8. The admin role: granted out of band (`make-admin`), never from a client-writable field, only to
   verified accounts, `isAdmin` stays server-side.
9. Double opt-in before mail from `onJoin`: confirmation only, no marketing or position, per-address
   limit, bounces.
10. Supply chain for the host: exact version, lockfile, read diffs, tarball checksum in CI, keep
    `better-auth` current, read-only `read:packages` token.

Added to the Starlight sidebar ("Start" group, after getting-started) and linked from
`getting-started.md` ("Before you go live") and the root `README.md`.

### Docs refresh

- `getting-started.md`: "Or: from a packed tarball" (`bun pm pack`, `file:` dependency,
  `examples/tanstack-start`, `bun run example:install`); a "Configure Better Auth" section with
  `trustedOrigins` including the app's own origin and port; "Mount the handler" with the TanStack
  Start `src/routes/api/auth/$.ts` splat route; "Create the tables" for Kysely/Prisma (`npx auth
generate`) and Drizzle (exact schema keys `waitlistEntry` and `earlyAccess`, the SQLite column
  shape, `drizzle-kit generate`, and `npx auth generate --output` as the safe way to follow
  renames); the stale "panel does not list early-access entries yet" removed; the local-try section
  points at the example on port 3100.
- `admin-panel.md`: the `theme`, `user`, `backHref` and `signInHref` props in the example; a note
  that URL props are checked and what happens to an unsafe one ("still, pass values you control");
  "What it shows" rewritten for the sidebar with Waitlist and Early access subsections and the
  no-add-ons screen.

## Decisions taken during the build, and why

1. **Allow-list, not deny-list.** Rejecting `javascript:` and `data:` by name misses `vbscript:`,
   `blob:`, `file:` and whatever comes next. Allowing only `http`, `https` and relative paths is
   complete by construction. Protocol-relative URLs are rejected too, because `//evil.example`
   would send the admin to another origin that inherits the page's scheme.
2. **Reject control characters instead of normalizing.** Browsers strip tabs, newlines and some
   other characters from inside a URL before parsing, which is how `java\tscript:` becomes
   `javascript:`. Normalizing would have to mirror each browser; rejecting is simpler and has no
   legitimate loss (no real logo URL contains a tab).
3. **Ignore, do not throw.** The props are set by the developer, not by users. A bad value should
   degrade visibly (no logo, no back button) rather than crash the panel on a typo.
4. **Guard at two layers.** `AdminPanel` sanitizes the props once; the primitives sanitize again.
   The duplication is deliberate: the primitives are exported and will be reused.
5. **The checklist does not promise what the kit does not yet do.** At the time of writing,
   verified-email linking (S1), unverified auto-approve refusal (S2) and status privacy (S3) were
   on NIW2-303, unmerged. The checklist tells the host to require verified emails "regardless of
   how the kit treats unverified addresses", which stays true before and after NIW2-303 lands.
6. **Every Better Auth option name in the checklist exists in 1.7.7.** While writing this spec,
   `ipAddressHeaders`, `trustedProxyHeaders`, `disableOriginCheck`, `disableCSRFCheck`,
   `useSecureCookies`, `requireEmailVerification` and the `secondary-storage` value were each found
   by name in the installed `better-auth@1.7.7` package. Their semantics were not re-verified
   against the Better Auth documentation.
7. **Drizzle guidance shows the shape, then recommends the generator.** The example hit the schema
   key trap (`waitlistEntry`, not `waitlist_entry`); the docs make the keys concrete with a SQLite
   snippet and then point at `npx auth generate --output` to stay in step with `schema` renames.

## Known gaps and follow-ups

- **The checklist is prose, not a check.** Nothing verifies a host's `trustedOrigins`,
  `rateLimit.enabled` or secret at runtime or in `doctor` (open question 1).
- **The Drizzle snippet is hand-maintained.** It will drift when NIW2-304 adds indexes and changes
  FK defaults; the generator remains the recommended path.
- **"The CLI is still being built"** in getting-started is stale relative to `main`, correct
  relative to this stack. Needs one line when the stack rebases.
- **The S2 docs example** (`autoApprove: ({ user }) => user.email.endsWith('@niway.dev')` in
  `early-access.md`) is still the unsafe version on this branch; NIW2-303 owns it.
- **Rate-limit section describes the kit's per-route limits as they are**: IP-keyed, only when the
  host enables Better Auth's limiter. S4 (per-email limit in the kit, never trust forwarded headers
  alone) is NIW2-303; when it lands, section 6 should say what the kit now does by itself.
- **No CSP example per framework.** The headers are shown once; how to set them in TanStack Start,
  Next.js or behind nginx is left to the host.
- **The URL guard is not applied to `WaitlistForm` or `EarlyAccessButton`** because they take no URL
  props today; a rule for future props is open question 2.
- **Docs screenshots** still show the AK-04 panel (an AK-07 gap, not fixed here).

## Acceptance criteria

State as of 2026-10-12. "Per PR #11" means reported by the PR description; this spec re-read the
code and ran `bun run check:ci`, not the full gate.

- [x] `isSafeUrl` and `safeUrl` exist in `@admin-kit/ui`, are exported, and allow only `http:`,
      `https:` and relative URLs (`packages/ui/src/url.ts`).
- [x] `javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, protocol-relative, backslash and
      whitespace/control-character variants are rejected (`url.test.ts`).
- [x] `AdminPanel` ignores unsafe `backHref`, `signInHref` and `branding.logoUrl`: no link, no
      `img`, the initial tile instead (`panel.test.tsx`).
- [x] `Brand`, `Logo` and `SidebarItem` apply the same guard independently of the panel.
- [x] A "Production checklist" page exists, is in the Starlight sidebar, and is linked from
      getting-started and the root README.
- [x] The checklist covers secret and base URL, `trustedOrigins`, secure cookies, origin check,
      email verification, rate limiting with shared storage and a trusted IP header, CSP with
      `frame-ancestors 'none'`, the admin role, double opt-in, supply chain (S13).
- [x] Every Better Auth option the checklist names exists in `better-auth@1.7.7` (checked by name
      while writing this spec).
- [x] getting-started documents the tarball install, `trustedOrigins` with port, the TanStack Start
      splat route, and Drizzle schema keys with `drizzle-kit generate`; the stale early-access
      statement is gone.
- [x] admin-panel documents all seven props and both sections.
- [x] The checklist makes no claim about kit behavior that another unmerged PR changes.
- [x] `bun run verify` passes (per PR #11).
- [ ] The docs site builds with the new page (`bun run docs` or the Astro build). **Not re-run**
      for this spec; `verify` does not build the docs app.
- [ ] A `doctor` check for the checklist's machine-checkable items. **Not done** (open question 1).

## Testing: failures this change must survive

Items marked "owned" have a test on the branch.

1. A `javascript:` URL, in any letter case, reaches an `href` or `src`. Owned: `url.test.ts`,
   `panel.test.tsx`.
2. A scheme split by a tab, newline, carriage return or an invisible separator (`U+2028`,
   `U+00A0`, `U+0000`, `U+0001`) bypasses the check. Owned.
3. A `data:` SVG becomes the logo. Owned (unit and panel test).
4. A protocol-relative URL (`//host`, `/\host`, `\\host`) sends the admin to another origin. Owned.
5. A legitimate relative URL (`/logo.svg`, `./back`, `?tab=1`, `#top`) is rejected and the panel
   loses its logo or back button. Owned: the accepted-values cases.
6. A non-string (`undefined`, `null`, a number) reaches the guard. Owned.
7. An unsafe value throws and takes the panel down. Owned: the panel test renders and finds the
   list.
8. A primitive (`Brand`, `Logo`, `SidebarItem`) is reused outside `AdminPanel` with an unsafe
   `href` or `src`. Owned at the code level by the second check; the primitives' own tests for it
   are not on the branch (follow-up).
9. The checklist names a Better Auth option that does not exist in the supported version. Owned
   once, by hand, while writing this spec; not by a test. A follow-up could grep the docs' option
   names against the installed types in CI.
10. The checklist claims a kit behavior that another PR has not merged. Not testable; reviewed by
    reading. Section 5 and section 6 are the places to re-read when NIW2-303 lands.
11. The docs sidebar links a slug that does not exist. Not owned by `verify`; the Astro build is
    the detector.
12. The Drizzle snippet drifts from the kit's models. Not owned; the recommendation to use the
    generator is the mitigation.

## Sources and unverified claims

- Audit file `admin-kit-wt/_audit/findings.md` (2026-10-12): S11 "`logoUrl`, `backHref`,
  `signInHref` not scheme-checked (`javascript:` would run). Developer-set props. Fixed in
  NIW2-306." and S13 "No docs guidance on `trustedOrigins`, secure cookies, CSP,
  `frame-ancestors` for the admin route. Done in NIW2-306." The file lives outside the repository.
- The Linear issue says "33 cases" for the URL tests; this spec counts 10 accepted, 21 rejected and
  3 non-string inputs in `url.test.ts`, plus one panel test.
- Better Auth option names were checked for presence in the installed `better-auth@1.7.7`
  package, not against its documentation; the behavior described for each (defaults, what
  `trustedProxyHeaders` does) comes from the checklist's author and was not re-verified.
- The browser behavior claims (tab and newline stripping inside URLs, backslash treated as slash in
  special URLs) come from the `url.ts` comments and the WHATWG URL parser as remembered; they were
  not re-tested in a browser for this spec.
- No ADR is created by this spec. The URL guard is a small, reversible fix covered by the
  decisions table; the checklist is documentation. ADR numbering for this stack starts at 0401
  (ADR-0401 on NIW2-300, ADR-0402 on NIW2-301) because other agents create ADRs in parallel.

## Change log

| Date       | Change                                                         | Approved by |
| ---------- | -------------------------------------------------------------- | ----------- |
| 2026-10-12 | Retroactive spec written from PR #11, the branch and the audit | pending     |
