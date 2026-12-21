# @niway/admin-kit

Opinionated product subsystems every app rebuilds (waitlist, early access, feature flags), shipped as three layers that install together: an admin web panel, migrations and backend logic.

This package is published to public npm, under Apache-2.0.

## Install

```bash
bun add @niway/admin-kit
```

## Entry points

| Import                                        | What it is                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| `@niway/admin-kit`                            | Core: host adapter, lifecycle, hooks                                                 |
| `@niway/admin-kit/waitlist`                   | Waitlist add-on (Better Auth plugin)                                                 |
| `@niway/admin-kit/early-access`               | Early-access add-on                                                                  |
| `@niway/admin-kit/features`                   | Features add-on: typed flags and Labs opt-in                                         |
| `@niway/admin-kit/client`                     | Browser client and Better Auth client plugin                                         |
| `@niway/admin-kit/adapters/cloudflare-access` | Cloudflare Access identity (experimental): verifies the Access token with Web Crypto |
| `@niway/admin-kit/providers/captcha`          | Captcha providers (experimental): Turnstile, Better Auth passthrough, test           |
| `@niway/admin-kit/providers/email`            | Email providers (experimental): Resend, Cloudflare, SMTP, memory                     |
| `@niway/admin-kit/react`                      | Provider, `WaitlistForm`, `EarlyAccessButton`, `useFeature`                          |
| `@niway/admin-kit/admin`                      | Static admin panel `AdminPanel`                                                      |
| `@niway/admin-kit/admin.css`                  | Precompiled panel stylesheet                                                         |
| `admin-kit` (bin)                             | CLI                                                                                  |

Better Auth is a peer dependency: it is the first supported host. See the docs site for the waitlist guide.

License: Apache-2.0.
