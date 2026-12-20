---
title: Production checklist
description: What the host app must configure before the waitlist, early access and the admin panel face the internet.
---

Admin Kit adds public endpoints (join a waitlist, check a status, request early access) and an
admin panel to your Better Auth app. Most of what keeps them safe is **host configuration**: it
belongs to Better Auth, your framework and your proxy, not to the kit, and it is needed whatever
version of the kit you run. Go through this list before the first real deploy.

## 1. Secret and base URL

```ts
betterAuth({
  secret: process.env.BETTER_AUTH_SECRET, // at least 32 random characters
  baseURL: process.env.BETTER_AUTH_URL, // the public https origin, e.g. https://app.example.com
})
```

- Generate the secret once (`openssl rand -base64 32`), keep it in your secret manager and never
  commit it. Rotating it signs everyone out.
- Set `BETTER_AUTH_URL` explicitly. Do not let Better Auth infer it from request headers.
- Use a different secret for each environment.

## 2. Trusted origins

`trustedOrigins` lists every origin allowed to call the auth endpoints from a browser. Include your
app's own origin (scheme, host **and port**) and nothing broader:

```ts
trustedOrigins: ['https://app.example.com']
```

A missing origin shows up as `403 Invalid origin` on sign-in and on every panel call. Do not use
`*` or a wildcard that matches domains you do not control.

## 3. Secure cookies

Better Auth marks cookies `Secure` in production already. Make it explicit so a misconfigured
`NODE_ENV` cannot turn it off, and serve the app over HTTPS only:

```ts
advanced: {
  useSecureCookies: true,
}
```

## 4. Keep the origin check on

Better Auth rejects state-changing requests whose `Origin` is not trusted. That is the CSRF
protection for the approve, reject and revoke endpoints. **Never set
`advanced.disableOriginCheck` or `advanced.disableCSRFCheck` to `true`**, not even to get past a
local-development error; fix `trustedOrigins` instead.

## 5. Require verified emails

```ts
emailAndPassword: { enabled: true, requireEmailVerification: true },
emailVerification: {
  sendVerificationEmail: async ({ user, url }) => { /* send it with your mailer */ },
  sendOnSignUp: true,
},
```

Why it matters here: the waitlist matches an entry to a user by email address, and you may approve
people by email or by domain rule. If anyone can sign up as `ceo@acme.com` without proving they own
that inbox, they can claim a waitlist approval meant for someone else, or pass an email-domain
auto-approve rule. Requiring verification closes that gap in your host regardless of how the kit
treats unverified addresses.

## 6. Rate limiting

The kit declares per-route limits for its public endpoints (waitlist `join` and `status`, early
access `request` and `status`, the features user endpoints) and hands them to Better Auth. They only take effect if Better Auth's limiter is running:

```ts
rateLimit: {
  enabled: true, // on by default only in production; set it explicitly
  storage: 'database', // or 'secondary-storage'
  window: 60,
  max: 100,
},
```

- **Use shared storage on more than one instance.** The default `memory` storage is per process,
  so with N instances the effective limit is N times higher and a restart resets it. Use
  `'database'` (needs the `rateLimit` table from `npx auth generate`) or `'secondary-storage'`
  with Redis or similar.
- **Tell Better Auth which header carries the real client IP.** Limits are keyed by IP address. By
  default it reads `x-forwarded-for`, which a client can set to any value: if your proxy does not
  overwrite it, an attacker rotates the header and never hits the limit. Configure the one header
  your edge sets itself, and make sure the proxy strips any copy sent by the client:

  ```ts
  advanced: {
    ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] }, // Cloudflare
    // ['x-real-ip'] with nginx using `proxy_set_header X-Real-IP $remote_addr;`
  },
  ```

- **Watch for the startup warning.** When the limiter is on and neither `ipAddressHeaders` nor
  `trustedProxies` is set, the kit logs one `admin-kit:` warning at startup. `admin-kit doctor`
  reports `rate-limit IP source` as a warning from the source text alone, even with the limiter
  off, until `advanced.ipAddress` names a source. `doctor` also fails when `disableOriginCheck` or
  `disableCSRFCheck` is `true`.
- **Never trust a raw `X-Forwarded-For`.** Do not enable `advanced.trustedProxyHeaders` unless a
  proxy you control is the only way to reach the app.
- Put your own limit in front as well (CDN, WAF or reverse proxy) for the join endpoint.

## 7. Content-Security-Policy and framing

The admin panel can approve people and run actions, so it must not be framed by another site
(clickjacking). Send these headers on the route that mounts `AdminPanel`:

```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: same-origin
```

`frame-ancestors 'none'` is the important part; `X-Frame-Options: DENY` is a fine extra for old
browsers. Adjust `img-src` to wherever your `logoUrl` is hosted, and add whatever scripts or
styles your own framework needs (for example a nonce for inline scripts). `admin.css` is a plain
stylesheet, so no `unsafe-inline` is needed for the panel itself. Test the policy in
report-only mode first (`Content-Security-Policy-Report-Only`).

## 8. The admin role

The panel and the `list`, `approve`, `reject` and `revoke` endpoints are for admins. By default a
user is an admin when their `role` contains `admin` (Better Auth's `admin()` plugin). Grant it
carefully:

- Do it out of band: a one-off script or a SQL statement run by someone with database access. The
  example's `bun run make-admin <email>` does exactly that.
- Never grant it from a sign-up form, a request body or a field the user can set. The `role` field
  must not be writable from the client (the `admin()` plugin keeps it server-side; do not add it to
  `user.additionalFields` with `input: true`).
- Grant it only to verified accounts, keep the list short, and review it. Revoke by clearing
  `role`.
- If you need a different rule, pass `isAdmin` to the plugin; keep it a server-side check.

## 9. Double opt-in before mail from `onJoin`

`POST /waitlist/join` is public: anyone can submit any email address. If `onJoin` sends mail, you
are mailing people who never asked for it, and an attacker can use you to spam a victim or burn
your sender reputation.

- Send nothing but a **confirmation** message to the address (double opt-in). Only treat the entry
  as confirmed once the person follows the link.
- Do not include marketing content or the position in line in that first message.
- Rate-limit by address as well as by IP, and handle bounces.

## 10. Supply chain

- Pin `@niway/admin-kit` to an exact version (no `^` or `~`) and commit your lockfile.
- Read the release notes and the diff before every upgrade, especially for a package that handles
  authentication and admin actions. Upgrade on a branch and run your tests.
- If you install from a tarball, keep it in a place only your build can write to, and check its
  checksum in CI.
- Keep `better-auth` up to date: it is a peer dependency and carries most of the security
  surface.
