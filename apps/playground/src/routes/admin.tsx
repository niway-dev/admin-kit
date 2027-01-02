import { AdminPanel, type AdminPanelProps, type AdminSection } from 'niway-admin-kit/admin'
import 'niway-admin-kit/admin.css'
import { Badge, Meter } from 'niway-admin-kit/ui'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'
import { InvitesSection } from '../lib/invites-section'
import type { PlaygroundPersonMeta } from '../server/auth'

// The host's own section. Declared outside the component, so the list is stable.
const sections = [
  { id: 'invites', title: 'Invites', icon: 'mail', render: () => <InvitesSection /> },
] as const satisfies readonly AdminSection[]

/** The playground's slots in the People section: its plan and usage. */
const people: NonNullable<AdminPanelProps['people']> = {
  renderRowMeta: (person) => {
    const meta = person.meta as PlaygroundPersonMeta | null
    if (!meta) return null
    return (
      <>
        <Badge tone={meta.plan === 'pro' ? 'accent' : 'neutral'}>{meta.plan}</Badge>
        <Meter compact label="Storage" value={meta.storageMb} max={meta.storageLimitMb} />
      </>
    )
  },
  renderUserDetail: (person) => {
    const meta = person.meta as PlaygroundPersonMeta | null
    if (!meta) return null
    return (
      <>
        <Badge tone={meta.plan === 'pro' ? 'accent' : 'neutral'}>{meta.plan} plan</Badge>
        <Meter
          label="Storage"
          value={meta.storageMb}
          max={meta.storageLimitMb}
          detail={`${meta.storageMb} of ${meta.storageLimitMb} MB`}
        />
      </>
    )
  },
}

/** The host's ids and the add-ons', as `AdminPanel` types them. */
type SectionId = NonNullable<AdminPanelProps<'invites'>['section']>
const SECTION_IDS: readonly SectionId[] = [
  'waitlist',
  'earlyAccess',
  'features',
  'people',
  'banners',
  'feedback',
  'invites',
]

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
      branding={{ appName: 'Playground admin' }}
      locale="en"
      backHref="/"
      signInHref="/sign-in"
      user={session ? { name: session.user.name, email: session.user.email } : undefined}
      sections={sections}
      people={people}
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
