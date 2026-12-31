---
title: Features
description: The features add-on - a registry of typed flags in your code, state in your own API, per-person grants and a Labs opt-in.
---

Features gives your app its own feature flags without a vendor. You declare the **registry in code**
(typed keys, an offline default, and whether a key is a Labs experiment). The backend stores only
**state per known key**: a mode, per-person grants and per-person opt-ins. A client asks one
endpoint and gets a map of key to boolean. It is a Better Auth server plugin, with endpoints under
`/api/auth/features/*` and a Features section in the [admin panel](/admin-panel/).

The server never sends code, expressions or anything but booleans for keys the client already
compiled against, so a flag can only switch between paths that already shipped. A client can opt in
only where the server allows it; it can never grant itself a flag. Percentage rollouts, A/B
experiments and non-boolean remote values are out of scope.

## Install

The registry is the first step: the add-on is useless without it.

```ts
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { features } from 'niway-admin-kit/features'

export const featuresPlugin = features({
  registry: {
    'new-editor': { default: false, labs: true },
    'maintenance-banner': { default: false },
  },
})

export const auth = betterAuth({
  // ...
  plugins: [admin(), featuresPlugin],
})
```

Then generate the schema with the Better Auth CLI (`npx auth generate`, or `npx auth migrate`). It
adds two models, `featureState` and `featureGrant`, and `featureGrant` has a composite unique index
on `(userId, key)`. The models reference `user`, so install it in an app that has sign-in.

Browser side:

```ts
import { createAuthClient } from 'better-auth/react'
import { featuresClient } from 'niway-admin-kit/client'

export const authClient = createAuthClient({ plugins: [featuresClient()] })
```

## The registry

Each key is validated when the plugin is constructed: `^[a-z][a-z0-9-]*$`, up to 100 characters,
unique, and at most 100 keys. `default` is the value when nothing else decides and what an offline
client uses. `labs: true` marks an experiment a person may opt into. The registry carries no titles
or descriptions: clients own the copy, so they can localize it.

Keys are typed. `FeatureKeyOf<typeof featuresPlugin>` is the union of your keys, and an unknown key
is a type error in code and a `400` with code `UNKNOWN_FEATURE` over HTTP. An admin cannot create a
dead flag by typing a key the registry does not have.

```ts
import type { FeatureKeyOf } from 'niway-admin-kit/features'

type Key = FeatureKeyOf<typeof featuresPlugin> // 'new-editor' | 'maintenance-banner'

// Server: reads the database on every call, so changes show up immediately.
if (await featuresPlugin.isEnabled(session.user.id, 'new-editor')) {
  // ...
}
await featuresPlugin.isEnabled(null, 'new-editor') // a signed-out caller: modes and defaults only
const all = await featuresPlugin.evaluate(session.user.id) // Record<Key, boolean>
```

## Modes and the effective value

Each key has a mode, set by an admin: `on` (everyone), `off` (nobody) or `targeted` (the default,
until an admin sets one). It also has `optInAllowed`, which only a `labs` key can switch on.

For a registry key and a person, the value is decided in this order (ADR 0702):

1. `mode on` is `true`. `mode off` is `false`. The admin's global decision wins outright; `off` is
   the kill switch and beats every grant.
2. Otherwise (`targeted`): a `granted` row for the person is `true`. When the
   [early-access](/early-access/) add-on is installed and declares the same key, an `approved`
   early-access entry counts as a `granted` row (read-through, nothing is copied).
3. Otherwise: if the key is `labs`, opt-in is allowed and an `opt-in` row exists for the person,
   `true`.
4. Otherwise: the registry default.

Signed-out callers stop after step 1 and fall to step 4. Setting `optInAllowed` back to `false`
ends an experiment for everyone who opted in without deleting their rows, so turning it on again
restores their choice.

## Endpoints

| Route                      | Who   | What                                                                        |
| -------------------------- | ----- | --------------------------------------------------------------------------- |
| `GET /features/me`         | any   | The flag map. Works without a session: modes and defaults only              |
| `GET /features/labs`       | user  | Labs keys with `available` and the person's `optedIn`                       |
| `POST /features/opt-in`    | user  | `{ key, enabled }`. `403` for a non-labs key, `optInAllowed: false` or off  |
| `GET /features/config`     | admin | The registry keys with `labs`, and the modes                                |
| `GET /features/list`       | admin | Every key with mode, `optInAllowed`, grant and opt-in counts                |
| `GET /features/stats`      | admin | Totals per mode, grants and opt-ins                                         |
| `POST /features/set-state` | admin | `{ key, mode, optInAllowed }`                                               |
| `POST /features/grant`     | admin | `{ key, userId or email }`, idempotent                                      |
| `POST /features/revoke`    | admin | `{ key, userId }`. Removes a grant, never a person's own opt-in             |
| `GET /features/grants`     | admin | `?key=&limit=&offset=`: who has a grant or opt-in, with their account       |
| `GET /features/people`     | admin | `?q=`: up to 10 people whose email or name contains it, to pick for a grant |

User endpoints are rate limited per IP (60 requests a minute by default; set
`features({ rateLimit: { window, max } })`, or `rateLimit: false` to leave it to Better Auth's
global limit). Admin endpoints answer `401` without a session and `403` for a signed-in non-admin;
by default an admin is a user whose `role` contains `admin`. Change the roles with `adminRoles`, or
replace the rule with `isAdmin: ({ user }) => ...` or an `access` policy chain, the same as in
early access.

## Clients outside the browser

A desktop or mobile app uses the same endpoints with a bearer session instead of the cookie. The
contract is versioned (`version: 1`):

```http
GET /api/auth/features/me
Authorization: Bearer <session token>   (or the session cookie)

200 { "flags": { "native-cursor-capture": true, "bypass-login": true }, "version": 1 }
```

Keep a typed registry in the client, with a default for each key, and follow these rules:

- **Drop keys you do not know.** The server may know more keys than this build of the app. Never
  evaluate or store a key that is not in your own list.
- **A missing key uses your default.** Never treat "unknown" as `true`.
- **Cache the last map** and fall back to your defaults while offline. Read the endpoint again on
  launch and on sign-in.

If your app's accounts live in another backend, its server reads the flags for its users instead: see [Let your app read the flags](/where-data-lives/#3-let-your-app-read-the-flags).

## The Labs flow

1. The host marks a key `labs: true` in the registry and ships the code behind it.
2. An admin opens the Features section of the panel and switches **Opt-in allowed** on for the key
   (mode stays `targeted`).
3. A person sees the key in `GET /features/labs` with `available: true` and turns it on with
   `POST /features/opt-in { key, enabled: true }`. Turning it off is always allowed.
4. From then on `GET /features/me` is `true` for that person, until an admin switches the key
   `off`, or turns opt-in off.

An admin grant and an opt-in share one row per person and key. Granting someone who opted in
promotes their row to a grant; they can no longer opt out of it, and revoking removes only grants.

## In React

```tsx
// Typed from the same plugin. Import the type only, never the server module's code.
import { createUseFeature } from 'niway-admin-kit/react'
import type { featuresPlugin } from '../server/auth'

export const useFeature = createUseFeature<typeof featuresPlugin>()

function Editor() {
  const { data: session } = authClient.useSession()
  const on = useFeature('new-editor', { refreshKey: session?.user.id })
  return on ? <NewEditor /> : <OldEditor />
}
```

The hook reads the client of the nearest `AdminKitProvider`, or takes `{ client }`. It fetches
`/features/me` once per client and caches it, returns `false` until the answer arrives and for any
key the server did not send, and keeps only booleans. Pass `refreshKey` (a user id, `null` when
signed out) so a change of person fetches the map again; `refreshFeatures(client)` forces a read.
Hiding UI is a convenience; protect the real thing on the server with `isEnabled`.

## Customize in the backend

```ts
features({
  registry: { 'new-editor': { default: false, labs: true } },

  // Rename the tables and columns. The API shape does not change.
  schema: {
    featureState: { modelName: 'flag_state', fields: { key: 'flag_key' } },
    featureGrant: { modelName: 'flag_grant' },
  },

  hooks: {
    onStateChange: ({ key, state, actor }) => {},
    onGrant: ({ grant, user, actor }) => {},
    onRevoke: ({ key, userId, actor }) => {},
    onOptIn: ({ key, enabled, user }) => {},
  },
})
```

A hook runs after the change is saved. If it throws, the error is logged and the change stays.
