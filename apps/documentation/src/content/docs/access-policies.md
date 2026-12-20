---
title: Access policies
description: Decide who may use the admin endpoints with a server-side chain of policies - adminSince, roles, user ids, email domains, IP, URL token and SSO group.
---

The admin endpoints and the panel are guarded by a **policy chain** you declare in the backend. Every admin request resolves the session first, then runs the chain on the server. A denied request answers `403` with the id of the policy that denied it, and the panel shows a short reason for it.

Until the core `adminKit()` plugin exists, `access` is accepted by each add-on (`waitlist`, `earlyAccess` and `features`) exactly where it accepts `isAdmin`, and the `adminSince` column is declared by a helper you add to your user model. Both move into `adminKit()` later. Passing `access` and `isAdmin` together throws when the plugin is created.

## Configure

```ts
import { adminSinceField, policies, waitlist } from '@niway/admin-kit'

export const auth = betterAuth({
  user: { additionalFields: { ...adminSinceField() } },
  plugins: [
    waitlist({
      access: {
        mode: 'any', // default; 'all' needs every policy to grant
        policies: [
          policies.adminSince(),
          policies.users(process.env.CONSOLE_ADMIN_USER_IDS!.split(',')),
          policies.emailDomains(['niway.dev']),
        ],
      },
    }),
  ],
})
```

`adminSinceField()` returns `{ adminSince: { type: 'date', required: false, input: false } }`. Run your auth migration afterwards to add the column. `input: false` keeps users from setting it themselves.

## How a request is evaluated

1. No session: `401`. No policy runs.
2. Policies run in the order you list them.
3. `any` (default): the first policy that grants wins and the rest are skipped. If none grants, the answer is `403 POLICY_DENIED` with the **last** policy's id.
4. `all`: the first policy that denies wins and its id is reported. If none denies, the request is granted.
5. A policy that throws or rejects counts as a denial and is logged at `error` level with its id. It can never turn into a grant.
6. An empty chain throws when the plugin is created, and `evaluateAccess` denies it with the id `none`.

The 403 body is `{ "code": "POLICY_DENIED", "message": "Access policy denied", "policy": "users" }`.

## Policies

Each built-in has a stable id; the panel has a reason text for every one in English and Spanish. A `custom` policy shows the generic text.

| Policy                                                                                     | Id              | Grants when                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `policies.adminSince()`                                                                    | `admin-since`   | `user.adminSince` is a timestamp that is not in the future. `null` is not an admin.                                                                                                                    |
| `policies.role(roles = ['admin'])`                                                         | `role`          | the user's comma-separated `role` holds one of `roles`.                                                                                                                                                |
| `policies.users(ids)`                                                                      | `users`         | the user id is in the list. Entries are trimmed and empty ones dropped; an empty list throws.                                                                                                          |
| `policies.emailDomains(domains)`                                                           | `email-domains` | the part after the `@` equals a listed domain, ignoring case. `niway.dev` does not match `mail.niway.dev`. The user's email must be verified (`emailVerified` is `true`), otherwise the policy denies. |
| `policies.ipAllowlist(cidrs, { trustedProxies, ipResolver })` or `(cidrs, { edgeHeader })` | `ip-allowlist`  | the client IP is inside a listed IPv4 or IPv6 CIDR.                                                                                                                                                    |
| `policies.urlToken({ header, query, hash })`                                               | `url-token`     | the request carries a token whose SHA-256 equals `hash`.                                                                                                                                               |
| `policies.ssoGroup({ claim, groups, getClaims? })`                                         | `sso-group`     | the claim lists one of the groups.                                                                                                                                                                     |
| `policies.custom(id, fn)`                                                                  | your id         | `fn({ user, ctx, request })` returns `true`.                                                                                                                                                           |

### IP allowlist needs trusted proxies

Behind a proxy the client address only exists in `x-forwarded-for`, and any client can forge that header. The policy therefore refuses to be created unless you pass a non-empty `trustedProxies` list (IPs or CIDRs) and an `ipResolver(request)` that returns the **direct peer** address.

- If the peer is not a trusted proxy, the peer is the client and the header is ignored.
- If the peer is a trusted proxy, the client is the rightmost `x-forwarded-for` entry that is not itself a trusted proxy. A forged left part is never reached.
- A missing peer, a missing header behind a proxy or an unparsable address denies.

The limit: a `Request` does not carry the TCP peer, so the kit cannot know it. Correctness depends on your `ipResolver` (for example, the connection info your server runtime exposes) and on listing every proxy hop.

### IP allowlist behind an edge that sets the client address

On Cloudflare Workers there is no TCP peer to resolve: Cloudflare writes the client address into
`cf-connecting-ip` and overwrites any copy the client sent. Name that header instead:

```ts
policies.ipAllowlist(['203.0.113.0/24'], { edgeHeader: 'cf-connecting-ip' })
```

The policy reads only that header, denies when it is missing, holds a list or does not parse, and
ignores `x-forwarded-for`. Construction refuses `x-forwarded-for` and `forwarded`, which clients
can write. It is only as safe as the edge: use it when clients cannot reach the origin without
passing through it (`x-real-ip` set by your own nginx qualifies; a header nobody overwrites does
not).

### URL token is stored hashed

Configure the SHA-256 of the token, never the token:

```ts
// echo -n "$TOKEN" | shasum -a 256
policies.urlToken({ header: 'x-admin-token', hash: process.env.ADMIN_TOKEN_SHA256! })
```

The kit hashes what the request sends and compares the two digests in constant time, with Web Crypto, so it also runs on Workers. The token is never passed to a logger. A token in a query string can still land in your proxy's access log, so prefer the header. The policy runs after the session exists: a token alone does not sign anyone in.

### SSO group claims

`ssoGroup` reads `user.claims[claim]` (an array of strings, or one string). The Better Auth adapter does not fill `claims`, so pass `getClaims(ctx, user)` to read them from wherever your SSO plugin keeps them. When `getClaims` is given it wins over `user.claims`.

### Operators behind Cloudflare Access (experimental)

A host that puts its admin routes behind Cloudflare Access can sign operators in from the Access
token instead of a second login. `cloudflareAccessIdentity` reads the token from the
`Cf-Access-Jwt-Assertion` header (or the `CF_Authorization` cookie), verifies its signature, issuer,
audience and expiry with Web Crypto, and returns a user with `emailVerified: true` and the token's
claims. It never trusts `Cf-Access-Authenticated-User-Email`, which anyone who reaches the origin
directly can set. Any failure means no user, so the route answers 401.

```ts
import { cloudflareAccessIdentity } from '@niway/admin-kit/adapters/cloudflare-access'
import { composeIdentity } from '@niway/admin-kit'

const identity = composeIdentity([
  cloudflareAccessIdentity({ teamDomain: 'https://example.cloudflareaccess.com', aud: env.ACCESS_AUD }),
  appSessionIdentity, // your own identity, so app users keep their sessions
])
```

The Access user is signed in, not an admin. Grant admin with a policy, for example
`policies.emailDomains(['example.com'])`, or with `mapUser(claims)`. Its `id` is the token's `sub`,
which is not the Better Auth user id of the same person. The published `waitlist()`,
`earlyAccess()` and `features()` plugins do not take an `identity` yet. The experimental route
adapter does (`toBetterAuthPlugin(definition, { identity })`), and it becomes public with the Better
Auth adapter subpath.

## Kaipu's allowlist

Kaipu authorizes by a comma-separated list of user ids in an environment variable. That is one line:

```ts
policies.users(process.env.CONSOLE_ADMIN_USER_IDS!.split(','))
```

## Making someone an admin

Set `adminSince` to now to grant and to `null` to revoke. A future timestamp does not grant yet.

```sql
UPDATE user SET adminSince = <unix-ms> WHERE email = 'ada@example.com';
UPDATE user SET adminSince = NULL WHERE email = 'ada@example.com';
```
