---
title: Admin panel
description: The static admin panel and the public components - one component, one stylesheet, no styling setup.
---

The panel is **static and opinionated**: every app gets the same panel. It renders what the
backend declares, so the only things you set in the UI are the app name, the logo, the accent
color, the theme and the language. Customization (field names, extra typed fields, hooks, actions) lives in
the backend.

## Mount it

```tsx
import { AdminPanel } from '@niway/admin-kit/admin'
import '@niway/admin-kit/admin.css'
import { createAdminKitClient } from '@niway/admin-kit/client'

// Same origin as the app, mounted at /api/auth by default.
const client = createAdminKitClient()

export function AdminRoute() {
  return (
    <AdminPanel
      client={client}
      branding={{ appName: 'Acme admin', logoUrl: '/logo.svg', accent: '#e11d48' }}
      locale="es"
      theme="system"
      user={{ name: 'Ada', email: 'ada@example.com' }}
      backHref="/"
      signInHref="/sign-in"
    />
  )
}
```

That is the whole integration. The panel can be mounted on any route; the person who opens it must
be an admin of the backend. Without a session it explains that (401), and for a signed-in
non-admin it says so (403), instead of showing an empty page.

| Prop         | What                                                                          |
| ------------ | ----------------------------------------------------------------------------- |
| `client`     | From `createAdminKitClient()`. The panel talks to the backend only through it |
| `branding`   | `appName`, `logoUrl`, `accent` (any CSS color). All optional                  |
| `locale`     | `en` or `es`. Default `en`                                                    |
| `theme`      | `system` (default), `light` or `dark`. Forces a scheme for the panel only     |
| `backHref`   | Where the sidebar's "Back to app" button goes. Hidden without it              |
| `signInHref` | Where "Sign in" goes on the signed-out screen. Hidden without it              |
| `user`       | `{ name?, email }` of the signed-in admin, shown at the bottom of the sidebar |

`logoUrl`, `backHref` and `signInHref` are checked before they are rendered. Only `http:`, `https:`
and relative URLs (`/logo.svg`, `./back`) are used; a `javascript:`, `data:` or protocol-relative
(`//host`) value is ignored, so the logo falls back to the app's initial and the button is not
shown. Still, pass values you control, not user input.

The panel is a full-screen app with a sidebar (one entry per installed add-on, with its pending
count), so mount it on a route without your own page chrome. Below 900px the sidebar becomes a
top bar.

## Demo data

The playground ships a dev-only seed. From `apps/playground` run `bun run seed` to add about 80
waitlist entries and 24 early-access requests to its local SQLite database. It is safe to run
twice.

## No styling setup

`admin.css` is **precompiled** when the package is built. You import one stylesheet and you are
done: no StyleX, Babel or PostCSS plugin in your build.

- Every class is a hashed, atomic class with the `ak-` prefix, and every CSS variable is hashed
  too. The stylesheet never styles a bare element (`button`, `*`, `body`), so it cannot restyle
  your app, and your global CSS cannot reach the panel through a shared class name.
- Tailwind's preflight and a plain CSS reset both leave the panel intact. The same panel, in an app
  with no CSS framework and in a Tailwind app:

![The panel in an app with plain CSS](../../assets/admin-panel/plain-css-light.png)

![The same panel in a Tailwind app, branded with a different accent](../../assets/admin-panel/tailwind.png)

- Light and dark follow the visitor's system setting.

![The panel in dark mode](../../assets/admin-panel/plain-css-dark.png)

- It works at phone width: the table scrolls inside its own frame and the page never scrolls
  sideways.

![The panel at phone width](../../assets/admin-panel/phone.png)

## What it shows

One sidebar entry per add-on the backend has installed, each with its pending count. The panel
asks the backend, and a section whose add-on is not installed does not appear. If no add-on is
installed, it shows how to install one. There are two sections.

### Waitlist

- stats per status, status tabs, search, source and language filters, sorting and paging, all
  done by the backend;
- one column per entry in `additionalFields`, generated from the backend schema;
- a button per declared `actions` entry, on each row and (when `bulk: true`) on a selection,
  always behind a confirmation and always ending in a toast with the result;
- a detail drawer for one entry, and approve / reject per row or in bulk.

### Early access

- requests by feature, status and search, filtered in the panel from the list the backend returns;
- approve, reject and (for approved requests) revoke, per row or on a selection, always behind a confirmation.

Add a field or an action in the backend and it shows up here with no UI code. Everything is
keyboard accessible, with a visible focus ring.

## Public components

```tsx
import { AdminKitProvider, WaitlistForm, EarlyAccessButton } from '@niway/admin-kit/react'
import '@niway/admin-kit/admin.css'

<AdminKitProvider client={client} locale="es" accent="#e11d48">
  <WaitlistForm source="landing" />
  <EarlyAccessButton feature="new-editor" />
</AdminKitProvider>
```

- `<WaitlistForm />` renders the email input plus one input per `additionalFields` entry (text,
  number, date, checkbox or a select for enums), validates required fields, includes the honeypot
  and shows the person's place in line. It reads the fields from the public
  `GET /waitlist/fields` endpoint.
- `<EarlyAccessButton feature="..." />` asks for access to one named feature and shows where the
  request stands. It renders nothing when the backend has no [early-access](/early-access/)
  add-on. For your own gating logic, use the `useEarlyAccess(feature)` hook.

Both components use the same `admin.css`.
