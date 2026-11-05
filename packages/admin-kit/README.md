# @niway/admin-kit

Opinionated product subsystems every app rebuilds (waitlist, early access, feature flags), shipped as three layers that install together: an admin web panel, migrations and backend logic.

This package is **private**. It is published to GitHub Packages, never to public npm.

## Install

Point the `@niway` scope at GitHub Packages, with a token that can read packages:

```ini
# .npmrc
@niway:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```bash
bun add @niway/admin-kit
```

## Entry points

| Import                          | What it is                                                  |
| ------------------------------- | ----------------------------------------------------------- |
| `@niway/admin-kit`              | Core: host adapter, lifecycle, hooks                        |
| `@niway/admin-kit/waitlist`     | Waitlist add-on (Better Auth plugin)                        |
| `@niway/admin-kit/early-access` | Early-access add-on                                         |
| `@niway/admin-kit/features`     | Features add-on: typed flags and Labs opt-in                |
| `@niway/admin-kit/client`       | Browser client and Better Auth client plugin                |
| `@niway/admin-kit/react`        | Provider, `WaitlistForm`, `EarlyAccessButton`, `useFeature` |
| `@niway/admin-kit/admin`        | Static admin panel `AdminPanel`                             |
| `@niway/admin-kit/admin.css`    | Precompiled panel stylesheet                                |
| `admin-kit` (bin)               | CLI                                                         |

Better Auth is a peer dependency: it is the first supported host. See the docs site for the waitlist guide.

License: AGPL-3.0-only.
