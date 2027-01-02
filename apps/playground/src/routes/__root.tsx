import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  useRouterState,
} from '@tanstack/react-router'
import { AdminKitProvider, BannerSlot } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Admin Kit playground' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  component: RootDocument,
})

function RootDocument() {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <Shell />
        <Scripts />
      </body>
    </html>
  )
}

function Shell() {
  const { data: session } = authClient.useSession()
  // The panel is a full-screen app with its own sidebar; every other page is a narrow column.
  const path = useRouterState({ select: (state) => state.location.pathname })
  const wide = path === '/admin'

  if (wide) {
    return (
      <div className="app--bare">
        <Outlet />
      </div>
    )
  }

  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">
          Admin Kit playground
        </Link>
        <Link to="/waitlist">Waitlist</Link>
        <Link to="/early-access">Early access</Link>
        <Link to="/labs">Labs</Link>
        <Link to="/feedback">Feedback</Link>
        <Link to="/admin">Admin</Link>
        {session ? null : (
          <>
            <Link to="/sign-in">Sign in</Link>
            <Link to="/sign-up">Sign up</Link>
          </>
        )}
      </header>
      {/* `refreshKey` drops one person's banner as soon as someone else signs in. */}
      <AdminKitProvider client={adminClient} locale="en">
        <BannerSlot path={path} refreshKey={session?.user.id ?? ''} />
      </AdminKitProvider>
      <main>
        <Outlet />
      </main>
    </div>
  )
}
