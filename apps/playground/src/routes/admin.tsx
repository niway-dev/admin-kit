import { AdminPanel, type AdminPanelProps, type AdminSection } from 'niway-admin-kit/admin'
import 'niway-admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'
import { InvitesSection } from '../lib/invites-section'

// The host's own section. Declared outside the component, so the list is stable.
const sections = [
  { id: 'invites', title: 'Invites', icon: 'mail', render: () => <InvitesSection /> },
] as const satisfies readonly AdminSection[]

/** The host's ids and the add-ons', as `AdminPanel` types them. */
type SectionId = NonNullable<AdminPanelProps<'invites'>['section']>
const SECTION_IDS: readonly SectionId[] = ['waitlist', 'earlyAccess', 'features', 'invites']

export const Route = createFileRoute('/admin')({
  // The section lives in the URL, so it survives a reload and can be shared.
  validateSearch: (search: Record<string, unknown>): { section?: SectionId } => ({
    section: SECTION_IDS.find((id) => id === search.section),
  }),
  component: Admin,
})

// The whole integration: one component, one stylesheet. No StyleX, no Babel,
// no PostCSS plugin in this app's build. The panel fills the screen, so the
// app shell hides its own header on this route.
function Admin() {
  const { data: session } = authClient.useSession()
  const { section } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AdminPanel
      client={adminClient}
      branding={{ appName: 'Playground admin', accent: '#6C2BFF' }}
      locale="en"
      backHref="/"
      signInHref="/sign-in"
      user={session ? { name: session.user.name, email: session.user.email } : undefined}
      sections={sections}
      section={section}
      onSectionChange={(next) => void navigate({ search: { section: next }, replace: true })}
      onSignOut={async () => {
        const { error } = await authClient.signOut()
        // The panel reports a rejection in a toast.
        if (error) throw new Error(error.message)
        await navigate({ to: '/sign-in' })
      }}
    />
  )
}
