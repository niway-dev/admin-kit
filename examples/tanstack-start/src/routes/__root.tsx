import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  useRouterState,
} from '@tanstack/react-router'
import { useEffect } from 'react'
import { authClient } from '../lib/auth-client'
import appCss from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Admin Kit example' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  component: RootDocument,
})

function RootDocument() {
  // Set once React has hydrated, so an end-to-end test can wait for it before
  // it types into a form that would otherwise submit natively.
  useEffect(() => {
    document.body.dataset.hydrated = 'true'
  }, [])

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
  // The admin panel is a full-screen app with its own sidebar; every other page is a narrow column.
  const bare = useRouterState({ select: (state) => state.location.pathname === '/admin' })

  if (bare) {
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
          Admin Kit example
        </Link>
        {session ? (
          <Link to="/admin">Admin</Link>
        ) : (
          <>
            <Link to="/sign-in">Sign in</Link>
            <Link to="/sign-up">Sign up</Link>
          </>
        )}
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  )
}
