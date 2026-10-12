import { AdminPanel } from '@niway/admin-kit/admin'
import '@niway/admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/admin')({ component: Admin })

// The whole integration: one component, one stylesheet. No StyleX, Babel or
// PostCSS plugin in this app's build. The panel fills the screen, so the app
// shell hides its own header on this route. Whoever opens it must be an admin
// (`bun run make-admin <email>`); anyone else gets an explanation, not a blank page.
function Admin() {
  const { data: session } = authClient.useSession()
  return (
    <div data-testid="admin-root">
      <AdminPanel
        client={adminClient}
        branding={{ appName: 'Example admin', accent: '#6C2BFF' }}
        locale="en"
        backHref="/"
        signInHref="/sign-in"
        user={session ? { name: session.user.name, email: session.user.email } : undefined}
      />
    </div>
  )
}
