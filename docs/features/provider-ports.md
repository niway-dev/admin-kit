---
title: Provider ports
description: The swappable providers (identity, store, schema, transport, email, captcha, rate limit) the add-ons run on, the shared route runner, and how Better Auth plugs in as one adapter.
lastVerified: 2026-12-31
paths:
  - packages/core/src/ports.ts
  - packages/core/src/router.ts
  - packages/core/src/identity.ts
  - packages/core/src/adapters/better-auth.ts
  - packages/core/src/adapters/better-auth-host.ts
  - packages/core/src/adapters/hono.ts
  - packages/core/src/adapters/drizzle.ts
  - packages/core/src/providers/rate-limit/
  - .oxlintrc.json
  - packages/core/src/adapters/cloudflare-access.ts
  - packages/core/src/host.ts
  - packages/core/src/providers/email/
  - packages/core/src/providers/captcha/
  - packages/ui/src/components/waitlist-form.tsx
  - packages/admin-kit/src/separate-service.test.ts
---

## What it does

Every add-on needs the same few things from its host: who is calling, where records live, how
the schema is written, how routes are served, and optionally email, captcha and a rate limiter.
Each of those is a port, a small interface in `packages/core/src/ports.ts`. Better Auth fills
them through one adapter; another host (for example a Cloudflare Worker behind Access, with its
own database) fills them with others, without loading Better Auth.

All of it is **experimental** until 1.0: the types carry `@experimental`, and the Better Auth
plugins (`waitlist()`, `earlyAccess()`, `features()`) remain the stable entry points.

## How it works

1. An add-on is described host-neutrally as an `AddonDefinition`: its `ModelDefinition`s and its
   `RouteDefinition`s (id, method, path, `auth`, Standard Schema input, optional `captcha` and
   `rateLimit`, handler).
2. A transport mounts the routes and runs each one through `executeRoute`
   (`packages/core/src/router.ts`), in this order:
   1. rate limit, keyed on the route key plus the trusted client address (429 `RATE_LIMITED`);
   2. captcha, token from the provider's header, else its body field, which is then removed
      from the input (400 `CAPTCHA_REQUIRED`, 403 `CAPTCHA_FAILED`);
   3. auth: `admin` runs the admin check or access policy chain (401, then 403), `user` needs a
      person, `optional-user` resolves one (a `machine` caller is neither, see [CLI](cli.md)),
      `public` skips the lookup;
   4. Standard Schema validation (400 `VALIDATION_ERROR`, first issue as the message);
   5. the handler.
3. `KitRuntime` carries what the runner needs: the identity port, the admin rule, the request
   and logger accessors, and the optional email, captcha and rate-limit providers with the
   `clientIp` resolver.
4. `composeIdentity([...])` tries identity providers in order; `withIdentity(host, identity)`
   gives the services a host whose caller comes from another identity.
5. On Better Auth, `toBetterAuthPlugin(definition, options)`
   (`packages/core/src/adapters/better-auth.ts`) turns a definition into a plugin: one endpoint
   per route keyed by the route id, the models through `betterAuthSchemaPort` (Better Auth's
   `mergeSchema` renames), and each route limit as a rule for Better Auth's own limiter. The
   same file has `betterAuthIdentity` (session plus `user`-table lookups) and `betterAuthStore`.

## Decisions

- **Ports are experimental and additive.** The owner chose the full provider set over a smaller
  cut because swappable providers are the point of the kit; marking the new types
  `@experimental` keeps the extra public surface from freezing before 1.0. `HostAdapter` stays,
  now as `IdentityPort & StorePort` plus secret, request and logger, so the services and custom
  hosts compile unchanged.
- **On Better Auth, input is validated before auth, as before.** `toBetterAuthPlugin` hands each
  route's Standard Schema to `createAuthEndpoint`, so Better Auth answers a malformed request
  with its own 400 and messages before the 401/403. Other transports use the runner's order
  (auth before validation). Changing Better Auth's order would have changed existing responses.
- **The runner does not read a client address on its own.** A rate limiter without a
  `clientIp` resolver is a configuration error. `trustedHeaderClientIp` refuses
  `x-forwarded-for` and `forwarded` with the same rule (`edgeHeaderName`) as
  `policies.ipAllowlist({ edgeHeader })`, so both trust the same headers. A request without the trusted header shares one
  `unknown` bucket, so stripping the header limits a client harder, never exempts it (see
  [rate limiting](rate-limiting.md)).
- **A captcha provider can be a passthrough.** `CaptchaPort.passthrough` (an addition to the
  spec's interface) tells the runner another layer, Better Auth's `captcha()` plugin, already
  verified the token, so a single-use Turnstile token is not redeemed twice. The body field is
  still stripped. A provider that throws counts as a failed verification.
- **`KitRuntime` holds the identity, not a whole host.** The runner only needs the caller, the
  admin rule and the request; the store stays with the services. This lets one runtime serve
  add-ons whose services use different stores.

- **Email has a caller: hooks.** Each add-on takes an `email` provider and hands it to hooks and
  actions as `ctx.email`. In a lifecycle hook the n-th message gets `<event.id>` or
  `<event.id>:<n>` as its default idempotency key, so a retried hook that sends in the same order
  maps each message to the same key. Resend honours the key; the Cloudflare binding and SMTP have
  none (SMTP only traces it in `X-Idempotency-Key`), so hooks on those record what they sent with
  `ctx.patch()`. A retry must build the same message: Resend answers 409 to a reused key with a
  different body, and `memoryEmail` throws in that case so tests see it. Feature-flag hooks have
  no event and get no default key. The kit itself sends no email.
- **Providers use `fetch` and host-given objects only.** `resendEmail` calls the HTTP API with a
  10-second timeout; `cloudflareEmail` takes the binding's structured `send()`; `smtpEmail` takes
  any `{ sendMail }` transport, so the package never depends on Nodemailer or an SDK. Every
  provider gives up after `timeoutMs` (default 10 s), because hooks run inside the request that
  caused the transition; a timed-out Cloudflare or SMTP send is not cancelled and may still arrive.

- **The join form carries the token; the host verifies it.** `<WaitlistForm />` takes a
  `captchaToken` or a `renderCaptcha` slot and sends the token in `x-captcha-response`, the header
  Better Auth's `captcha()` plugin and the kit's providers both read, so one form works with
  either. `turnstileCaptcha` has no header option for that reason; a custom provider that sets
  another `headerName` needs its own client call (`join(body, { headers })`). The kit ships no widget script. The form forgets a token after each submit because
  Turnstile tokens are single-use. _Rejected:_ bundling a Turnstile widget: it ties the UI package
  to one vendor's script.
- **Turnstile fails closed and checks what the host pins.** A network error, a timeout, a 5xx or
  an unreadable answer is `siteverify-unavailable`, never a pass; `expectedHostname` and
  `expectedAction` refuse tokens minted for another site or widget.

- **Cloudflare Access is an identity, verified, never a header.** `cloudflareAccessIdentity`
  checks the Access token (RS256 only, issuer, audience, expiry with 60 s skew, `sub` and `email`)
  against the team's published keys and returns null on any failure. It never reads
  `Cf-Access-Authenticated-User-Email`. Keys are cached for 5 minutes. An unknown `kid` refetches
  them, and a failed load is retried, at most every 30 seconds, so made-up `kid`s or a failing
  team domain cannot turn every request into a fetch. While reloads fail, cached keys keep
  verifying for up to an hour past their TTL, so one failed fetch does not lock operators out;
  the token checks stay strict.
  _Rejected:_ trusting the email header behind Access: it is only safe if the origin cannot be
  reached any other way, and the kit cannot check that.
- **An Access user is authenticated, not an admin.** Admin comes from an access policy or an
  explicit `mapUser`, so evaluation stays explicit and fails closed.
- **The waitlist is a definition; `waitlist()` is its Better Auth adapter.**
  `waitlistDefinition({ host, ... })` (`packages/waitlist/src/definition.ts`) holds the models,
  the twelve routes, the input schemas and the `userSignedUp` trigger, with no Better Auth
  import. `waitlist()` (`packages/waitlist/src/adapters/better-auth.ts`) writes one
  `createAuthEndpoint` per route, with the literal path and the definition's zod schema, and runs
  each through `executeRoute`; at startup it checks every endpoint's path and method against its
  route. `/waitlist/status` stays `public` and reads the user only when there is no token, so a
  token request never touches the session.
  _Rejected:_ `toBetterAuthPlugin(definition)`, which the spec named: its endpoints are loosely
  typed, so `authClient.waitlist.*` would lose its method names and body types.
- **Early access and features are definitions too.** `earlyAccessDefinition` and
  `featuresDefinition` hold their models and routes with no Better Auth import; `earlyAccess()`
  and `features()` mount them the same way `waitlist()` does, through the shared
  `betterAuthRouteRunner` and `assertEndpointsMatchRoutes`. `earlyAccess()` and `features()`
  expose their definition as `plugin.definition` (experimental), which the read-through needs.
- **The read-through is `wire(siblings)`.** `featuresDefinition().wire(siblings)` looks for the
  `early-access` definition and reads approved entries through its `api.approvedFeatures`, so
  features never touches the early-access model or imports the package. On Better Auth,
  `features()` builds the sibling map in `init` from the installed plugins' `definition`.
- **User lookups go through the identity port.** Grants, lists and hook retries call
  `findUserById` / `findUserByEmail` / `findUsersByIds` instead of reading a `user` table. The
  Better Auth host implements them with the same queries as before. A host without them lists
  entries and grants with `user: null`, answers a grant with 400 `USER_LOOKUP_UNAVAILABLE` (the
  grant hooks need the person's email), and fails a retry of a hook that needs the user.
  _Rejected:_ granting to an unresolved id: the hooks would get a user without an email.
- **Picking people is an optional `searchUsers` on the identity port.** With it and
  `findUserById` (a pick is granted by id),
  `GET /features/config` answers `peopleSearch: true` and the panel shows a search over
  `GET /features/people` (admins only, two characters or more, at most 10 people). Without it the
  panel keeps the email field, so an existing host needs no change. _Rejected:_ a list of every
  user with pages: an identity provider may not offer one, and finding someone still needs a search.
- **`waitlist()` takes `identity` and `captcha` (experimental).** Both default to the old
  behaviour: the Better Auth session, and no kit captcha. With Better Auth's `captcha()` plugin
  in front, pass `betterAuthCaptchaPassthrough()` or nothing, never a second verifier.
- **Better Auth lives only behind `/adapters/better-auth`.** `betterAuthHost`, `toApiError`,
  `fromEndpoint`, `fromAuthContext`, `betterAuthAdminCheck`, `warnUnsafeRateLimitConfig` and
  `BetterAuthCtx` moved from the `niway-admin-kit` root to `niway-admin-kit/adapters/better-auth`
  (in core, `src/better-auth.ts` became `src/adapters/better-auth-host.ts`), and `better-auth`
  is an optional peer. The root used to import `better-auth/api` at load, so a host without
  Better Auth crashed on `import 'niway-admin-kit'`. The move landed before the first release,
  so no published version had the old root names. The add-on plugins (`/waitlist`,
  `/early-access`, `/features`) still import Better Auth: they are the Better Auth mounting.
  `exports.test.ts` loads every subpath with `better-auth` made unresolvable and pins which ones
  need it.
- **`bun lint` guards the boundary.** Its `no-restricted-imports` rule, read from
  `.oxlintrc.json`, fails a value import of `better-auth` in `core`, `waitlist`, `early-access`
  or `features` outside `adapters/better-auth*.ts`, tests and `test-harness.ts`. Type-only
  imports are allowed: the `*Client()` plugins type themselves as `BetterAuthClientPlugin` and
  erase at build.
  _Rejected:_ a gitignore-style `group: ["better-auth"]`: it matches any path segment, so it also
  flagged the relative `./adapters/better-auth` re-exports. The rule uses an anchored `regex`.
- **The second host is Hono + Drizzle, and it proves the ports.** `createHonoAdapter` mounts the
  definitions' routes on a Hono app and runs them through `executeRoute`; `honoHost` makes the
  `HostAdapter` the definitions take from a store, an identity and a secret. `createDrizzleStore`
  is the store port over Drizzle SQLite (D1, libSQL); `defineDrizzleSqliteTables` and
  `sqliteMigrationSql` are the schema port, from the same model definitions. An end-to-end test
  (`packages/admin-kit/src/hono-drizzle.test.ts`) runs join, captcha, rate limit, Access admin,
  a failed hook, its retry, `ctx.patch` and email, and early access, with every `better-auth`
  import made to throw.
- **The add-ons have Better-Auth-free entry points.** `/waitlist/definition`,
  `/early-access/definition` and `/features/definition` export the definition, model and service
  without the plugin. Without them a Hono host would load Better Auth to reach
  `waitlistDefinition`, because `/waitlist` re-exports the plugin.
- **The store counts changed rows through `RETURNING`.** D1 reports `meta.changes`, libSQL
  `rowsAffected` and better-sqlite3 `changes`; `RETURNING id` gives the compare-and-set one answer
  on every SQLite driver.
  _Rejected:_ reading each driver's count field.
- **No foreign keys in the Drizzle schema.** Behind an external identity there is no `user` table
  for `userId` to point at; references stay indexed columns. Migrations are the host's.
- **Postgres is not supported yet.** The spec listed it for the store; the store uses only the
  shared query builder, but the schema port is SQLite-only and nothing tests Postgres, so the
  docs claim SQLite and D1 only.
- **Each optional peer loads from its own adapter.** The `bun lint` rule restricts `hono` to
  `adapters/hono.ts` and `drizzle-orm` to `adapters/drizzle.ts`, as it does Better Auth, and
  `exports.test.ts` loads every subpath with only the optional peers it declares.
- **`cloudflareRateLimit` cannot apply a route's `max` and `window`.** The Workers binding fixes
  its limit in wrangler config; the adapter can pick a binding per route key instead, and takes
  the binding's `period` so `Retry-After` matches it.
- **The Hono adapter requires `application/json` on every POST.** Better Auth checks the origin of
  cookie-authenticated POSTs; behind Access the identity also rides a cookie, so the adapter
  refuses any other content type. A cross-site form cannot send JSON without a CORS preflight,
  which closes cross-site requests without a list of trusted origins.
- **A bad body fails after the rate limit, captcha and admin check.** The adapter swaps the
  handler for one that throws, so a malformed POST answers the rate limit, captcha or auth error
  first, and its own 400 only once those pass.
  Better Auth validates its body schema first, so the two transports differ on this one case.
- **`drizzle-orm` is a `>=0.44.0 <0.46.0` peer, not the catalog's `^0.45.4`.** A caret on a 0.x
  version allows one minor, which would make hosts on 0.44 fail peer resolution even when they
  never import the Drizzle adapter. The range covers exactly what is tested: the lowest-peers job
  pins 0.44.0 and the lockfile runs 0.45. Widen it when a new minor passes the suite.

- **Two places to run, and no adapter per database.** The kit's tables live in the host's database
  (the default), or the kit runs as a separate service on its own database and talks to the app over
  HTTP. The app keeps the accounts and whatever it cannot work without (who may sign up); the kit
  looks people up through the identity port and pushes approvals from `onApprove`. The guide is
  `apps/documentation/src/content/docs/where-data-lives.md`, tested by
  `packages/admin-kit/src/separate-service.test.ts`. The lookups, the flags route and the push are
  host code: the kit ships no helper for them.
  _Rejected:_ Convex and Firebase store adapters: each needs its own compare-and-set, schema and
  test suite, while one HTTP contract serves every backend.
  _Reopen when:_ hosts turn the kit down because of the second deploy, or two hosts repeat the same
  HTTP code closely enough to ship it.

## Gotchas

- On Better Auth the captcha token must come in the header: Better Auth's body schema drops
  unknown keys before the handler, so a body `captchaToken` never reaches the runner.
- `toBetterAuthPlugin` returns loosely typed endpoints, so the stable plugins write their own
  typed endpoints over their definitions.
- Outside Better Auth, call `wire(siblings)` on every installed definition before serving
  requests, or features ignores early access. `createHonoAdapter` does it.
- Drizzle drops a negative `limit`, and SQLite needs a LIMIT before an OFFSET, so the store pages
  an offset-only query with `Number.MAX_SAFE_INTEGER`.
