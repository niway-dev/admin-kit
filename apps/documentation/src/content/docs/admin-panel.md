---
title: Admin panel
description: The admin panel, your own sections in it, and the public components - one component, one stylesheet, no styling setup.
---

The panel is **opinionated**: its built-in sections are the same in every app and render what the
backend declares, so field names, extra typed fields, hooks and actions are set in the backend. In
the UI you set the app name, the logo, the accent color, the theme and the language, and you may
[add sections of your own](#your-own-sections) after the built-in ones.

## Mount it

```tsx
import { AdminPanel } from 'niway-admin-kit/admin'
import 'niway-admin-kit/admin.css'
import { createAdminKitClient } from 'niway-admin-kit/client'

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

| Prop              | What                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------- |
| `client`          | From `createAdminKitClient()`. The built-in sections reach the backend only through it |
| `branding`        | `appName`, `logoUrl`, `accent` (any CSS color). All optional                           |
| `locale`          | `en` or `es`. Default `en`                                                             |
| `theme`           | `system` (default), `light` or `dark`. Forces a scheme for the panel only              |
| `backHref`        | Where the sidebar's "Back to app" button goes. Hidden without it                       |
| `signInHref`      | Where "Sign in" goes on the signed-out screen. Hidden without it                       |
| `user`            | `{ name?, email }` of the signed-in admin, shown at the bottom of the sidebar          |
| `sections`        | Your own sections, listed after the built-in ones                                      |
| `section`         | The section to show, when you keep it (in your URL, say)                               |
| `onSectionChange` | Called with the section id when the person picks one in the sidebar                    |
| `onSignOut`       | Shows "Sign out" in the sidebar and on the "no admin access" screen                    |

`logoUrl`, `backHref` and `signInHref` are checked before they are rendered. Only `http:`, `https:`
and relative URLs (`/logo.svg`, `./back`) are used; a `javascript:`, `data:` or protocol-relative
(`//host`) value is ignored, so the logo falls back to the app's initial and the button is not
shown. Still, pass values you control, not user input.

The panel is a full-screen app with a sidebar (one entry per installed add-on, with its pending
count, then one per section of yours), so mount it on a route without your own page chrome. Below 900px the sidebar becomes a
top bar.

## Demo data

The playground ships a dev-only seed. From `apps/playground` run `bun run seed` to add about 80
waitlist entries, 24 people and about 30 early-access requests to its local SQLite database. It is safe to run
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

- With no CSS reset at all, the browser's default margin on `body` leaves a gap around the panel.
  Add `body { margin: 0 }` to your stylesheet.

- Light and dark follow the visitor's system setting.

![The panel in dark mode](../../assets/admin-panel/plain-css-dark.png)

- It works at phone width: the table scrolls inside its own frame and the page never scrolls
  sideways.

![The panel at phone width](../../assets/admin-panel/phone.png)

## What it shows

One sidebar entry per add-on the backend has installed, each with its pending count. The panel
asks the backend, and a section whose add-on is not installed does not appear. If no add-on is
installed and you pass no sections, it shows how to install one.

### People

[People](/people/) (experimental) lists your app's accounts, searched by name or email and
filtered by status. It can block and activate an account, and with invitations on it invites new
addresses and lists the pending ones.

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

### Feature flags

One row per flag declared in the backend, with its mode and the people it is on for. See
[Features](/features/).

Add a field or an action in the backend and it shows up here with no UI code. Everything is
keyboard accessible, with a visible focus ring.

## Your own sections

A section is a page you write that lives in the panel's sidebar, next to the built-in ones. It is
built from `niway-admin-kit/ui`, so it looks like the rest of the panel and follows its theme and
language.

:::caution[A section is not an authorization boundary]
The panel does not protect your section or your data. **Every endpoint a section calls must check
for itself that the caller is an admin.** When no add-on is installed, the panel shows your
sections without having verified anyone.
:::

This example lists invites from two endpoints of the app's own, `GET /api/admin/invites` and
`DELETE /api/admin/invites/:id`:

```tsx
import { AdminPanel, type AdminPanelProps, type AdminSection } from 'niway-admin-kit/admin'
import 'niway-admin-kit/admin.css'
import { createAdminKitClient } from 'niway-admin-kit/client'
import {
  ConfirmDialog,
  DataTable,
  IconButton,
  PanelContent,
  SectionHeader,
  useToast,
} from 'niway-admin-kit/ui'
import { useEffect, useState } from 'react'

type Invite = { id: string; email: string; sentAt: string }
type InvitePage = { rows: Invite[]; total: number }

const PAGE_SIZE = 25

async function call(url: string, init?: RequestInit) {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`Request failed (${response.status})`)
  return response
}

function InvitesSection() {
  const toast = useToast()
  const [offset, setOffset] = useState(0)
  const [reload, setReload] = useState(0)
  const [data, setData] = useState<InvitePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<Invite | null>(null)

  useEffect(() => {
    const request = new AbortController()
    setError(null)
    call(`/api/admin/invites?offset=${offset}&limit=${PAGE_SIZE}`, { signal: request.signal })
      .then((response) => response.json())
      .then((page: InvitePage) => setData(page))
      .catch((cause: Error) => {
        if (!request.signal.aborted) setError(cause.message)
      })
    return () => request.abort()
  }, [offset, reload])

  return (
    <PanelContent>
      <SectionHeader title="Invites" />
      <DataTable
        aria-label="Invites"
        rows={data?.rows ?? null}
        columns={[
          { id: 'email', header: 'Email', mono: true },
          { id: 'sentAt', header: 'Sent', muted: true },
        ]}
        page={{ offset, limit: PAGE_SIZE, total: data?.total ?? 0 }}
        onPageChange={setOffset}
        error={error}
        onRetry={() => setReload((n) => n + 1)}
        rowActions={(invite) => (
          <IconButton
            icon="trash-2"
            size="sm"
            label={`Revoke ${invite.email}`}
            onClick={() => setRevoking(invite)}
          />
        )}
      />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        tone="danger"
        title="Revoke this invite?"
        description={revoking?.email}
        confirmLabel="Revoke"
        cancelLabel="Keep"
        // A rejection keeps the dialog open and shows the message.
        onConfirm={async () => {
          await call(`/api/admin/invites/${revoking?.id}`, { method: 'DELETE' })
          toast({ tone: 'success', title: 'Invite revoked' })
          setReload((n) => n + 1)
        }}
      />
    </PanelContent>
  )
}

// Declared outside the component, so the list is stable.
const sections = [
  { id: 'invites', title: 'Invites', icon: 'mail', render: () => <InvitesSection /> },
] as const satisfies readonly AdminSection[]

const client = createAdminKitClient()

// The ids `section` and `onSectionChange` use: yours and the built-in ones.
type SectionId = NonNullable<AdminPanelProps<'invites'>['section']>

export function AdminRoute(props: {
  section?: SectionId
  onSectionChange: (section: SectionId) => void
  signOut: () => Promise<void>
}) {
  return (
    <AdminPanel
      client={client}
      sections={sections}
      section={props.section}
      onSectionChange={props.onSectionChange}
      onSignOut={props.signOut}
    />
  )
}
```

A section has:

| Field    | What                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| `id`     | Unique. `waitlist`, `earlyAccess`, `features` and anything starting `kit-` are reserved and throw             |
| `title`  | The sidebar label                                                                                             |
| `icon`   | Optional. A built-in icon name (`mail`, `log-out`, ...) or a component that takes the panel's icon props      |
| `badge`  | Optional. A count or short text on the right of the sidebar entry                                             |
| `render` | Returns the page. It runs as a component of its own, so it may use hooks; its state is lost when you leave it |

A section of your own with the id `people` takes the place of the built-in People section, which
the panel then leaves out, even with the `people` add-on installed.

Return a `<PanelContent>` with a `<SectionHeader>` to get the same frame as the built-in sections.

**The section in the URL.** `section` and `onSectionChange` are optional. Without them the panel
keeps the choice itself. With them, pass your URL's value to `section`: `undefined` or an id that is
not in the sidebar shows the first section. Their types include your ids, so a typo does not
compile.

**Sign out.** The button is disabled while `onSignOut` runs, and a rejection is reported in a
toast. The panel does not ask the backend again afterwards, so navigate away. Better Auth's
`authClient.signOut()` resolves with `{ error }` instead of rejecting, so throw it:

```tsx
onSignOut={async () => {
  const { error } = await authClient.signOut()
  if (error) throw new Error(error.message)
  window.location.assign('/sign-in')
}}
```

**When the backend fails.** A 401 or 403 still blocks the whole panel. Any other failure of an
add-on is shown in that add-on's own section, so your sections stay usable; its Retry button asks
only that add-on again, without unmounting your sections. Without sections of yours, that failure
takes the whole screen.

## Tables and controls

```tsx
import { Button, DataTable, FormField, Input, useToast } from 'niway-admin-kit/ui'
```

`niway-admin-kit/ui` is the set of parts the built-in sections are made of.

- **Experimental**: names and props may change in a minor release until 1.0.
- **Only inside `<AdminPanel>`**: theme, language, dialogs and toasts come from the panel. Outside
  it they are not supported. No second stylesheet is needed; `admin.css` already covers them.
- Table parts, inputs and buttons take no `className` or `style`.

| Group   | Exports                                                                                                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table   | `DataTable`, `Table`, `TableHead`, `TableBody`, `TableRow`, `TableHeaderCell`, `TableCell`, `TablePagination`, `TableSkeleton`, `RowActions`, `Truncate`, `UserCell`                                  |
| Forms   | `Button`, `IconButton`, `FormField`, `FormStack`, `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`                                                                                                 |
| Dialogs | `Dialog`, `ConfirmDialog`, `Drawer`, `DrawerBody`, `useToast`                                                                                                                                         |
| Layout  | `PanelContent`, `SectionHeader`, `FilterBar`, `FilterField`, `FilterSpacer`, `FilterText`, `Toolbar`, `ToolbarCount`, `ToolbarSeparator`, `ButtonRow`, `Stack`, `Cluster`, `Grid`, `Tabs`, `TabPanel` |
| Display | `Badge`, `Card`, `EmptyState`, `Heading`, `Text`, `Padded`, `CodeBlock`, `FieldRow`, `VisuallyHidden`                                                                                                 |
| People  | `EntityList`, `EntityRow`, `Avatar`, `Meter`, `ActionMenu`, `ActionBanner`, `CopyField`, `StatTile`, `TileRow`                                                                                        |

Each component's props type is exported next to it (`DataTableProps`, `ButtonProps`, ...).
`useToast()` returns a function that keeps its identity:
`toast({ tone: 'success', title: 'Saved', description })`, with `success`, `error`, `warning` or
`info`.

### DataTable

`DataTable` shows one page of rows that your backend has already filtered and sorted. It holds no
data of its own: you pass the current sort, page and selection, and it tells you when they should
change. It infers the row type from `rows`.

| Prop                             | What                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `aria-label`                     | Required. The table's accessible name                                                                         |
| `rows`                           | The rows of this page, or `null` while they load                                                              |
| `columns`                        | `{ id, header, cell?, sortable?, mono?, muted? }`. `cell` may be left out when `id` is a text or number field |
| `rowId`                          | The row's key. Required unless the rows have a string `id`                                                    |
| `sort`, `onSortChange`           | `{ by, direction }` or `null`, where `by` is a column id. Pass both or neither                                |
| `page`, `onPageChange`           | `{ offset, limit, total }`, and the offset to show next. Pass both or neither                                 |
| `selection`, `onSelectionChange` | A `Map` from row id to row, kept across pages. Needs `rowLabel`                                               |
| `rowLabel`                       | How a row is named in its checkbox                                                                            |
| `selectionLabels`                | `{ all?, row?(label) }` replaces either checkbox name. Only with `selection`                                  |
| `density`                        | `default` (48px rows) or `comfortable` (56px)                                                                 |
| `error`, `onRetry`               | A message that replaces the rows, with a Retry button                                                         |
| `empty`                          | Shown when the page has no rows                                                                               |
| `footer`                         | Replaces the pager                                                                                            |
| `onRowClick`                     | Makes rows focusable and clickable; clicks on controls inside a row do not count                              |
| `rowActions`                     | Actions at the end of every row                                                                               |

### Long text in a cell

Text in a cell wraps. Two parts keep a column narrow or a row at a fixed height:

- `Truncate` cuts its text with an ellipsis at `maxWidth` pixels. Pass the full text as `title` so
  it shows on hover.
- `UserCell` stacks a name over an email, and neither line wraps, so a long value widens the
  column. Wrap a line in `Truncate` to cap it. It needs a 56px row: `density="comfortable"` on
  `DataTable`, or `tall` on a `TableCell`.

```tsx
import { DataTable, Truncate, UserCell } from 'niway-admin-kit/ui'

type Ticket = { id: string; name: string; email: string; subject: string }

export function Tickets({ rows }: { rows: Ticket[] | null }) {
  return (
    <DataTable
      aria-label="Tickets"
      density="comfortable"
      rows={rows}
      columns={[
        {
          id: 'email',
          header: 'From',
          cell: (row) => (
            <UserCell
              name={row.name}
              email={
                <Truncate maxWidth={220} title={row.email}>
                  {row.email}
                </Truncate>
              }
            />
          ),
        },
        {
          id: 'subject',
          header: 'Subject',
          cell: (row) => (
            <Truncate maxWidth={320} title={row.subject}>
              {row.subject}
            </Truncate>
          ),
        },
      ]}
    />
  )
}
```

### Compose your own table

`DataTable` is built only from parts that are exported, so when it is not enough you recompose them
instead of forking it. First, a table with `DataTable`:

```tsx
import { DataTable } from 'niway-admin-kit/ui'

type Order = { id: string; customer: string; total: number }
type OrdersProps = {
  rows: Order[] | null
  page: { offset: number; limit: number; total: number }
  onPageChange: (offset: number) => void
}

export function Orders({ rows, page, onPageChange }: OrdersProps) {
  return (
    <DataTable
      aria-label="Orders"
      rows={rows}
      columns={[
        { id: 'customer', header: 'Customer' },
        { id: 'total', header: 'Total', mono: true },
      ]}
      page={page}
      onPageChange={onPageChange}
    />
  )
}
```

The same table from the parts, with a footer of its own that keeps the pager. The states
(`loading` here) and the texts are now yours:

```tsx
import {
  FilterText,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TablePagination,
  TableRow,
  TableSkeleton,
} from 'niway-admin-kit/ui'

export function OrdersWithSum({ rows, page, onPageChange }: OrdersProps) {
  if (rows === null) return <TableSkeleton label="Loading orders" />
  const sum = rows.reduce((total, order) => total + order.total, 0)
  return (
    <Table
      aria-label="Orders"
      footer={
        <>
          <FilterText>This page adds up to {sum}</FilterText>
          <TablePagination page={page} onPageChange={onPageChange} />
        </>
      }
    >
      <TableHead>
        <TableRow>
          <TableHeaderCell>Customer</TableHeaderCell>
          <TableHeaderCell>Total</TableHeaderCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((order) => (
          <TableRow key={order.id}>
            <TableCell>{order.customer}</TableCell>
            <TableCell mono>{order.total}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
```

To give every table of your app the same defaults, wrap `DataTable` in a generic component. Make it
generic over `Columns` as well as `Row`, or `sort.by` widens to `string`. Take
`DataTableProps<Row, Columns>` whole: `Omit` or `Pick` would merge the paired props (`page` with
`onPageChange`, say) and the result no longer type-checks.

```tsx
import {
  DataTable,
  type DataTableColumn,
  type DataTableProps,
  EmptyState,
} from 'niway-admin-kit/ui'

export function AppTable<
  Row extends { id: string },
  const Columns extends readonly DataTableColumn<Row>[],
>(props: DataTableProps<Row, Columns>) {
  return (
    <DataTable
      {...props}
      empty={props.empty ?? <EmptyState compact icon="inbox" title="Nothing here yet" />}
    />
  )
}
```

## Public components

```tsx
import { AdminKitProvider, WaitlistForm, EarlyAccessButton } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'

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
