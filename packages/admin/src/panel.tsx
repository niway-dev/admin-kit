import {
  AdminKitProvider,
  Brand,
  Button,
  ButtonRow,
  Card,
  CodeBlock,
  EmptyState,
  MessageScreen,
  PanelContent,
  PanelLayout,
  PanelMain,
  PanelSidebar,
  PanelSkeleton,
  PanelSpacer,
  SectionHeader,
  SidebarBackSlot,
  SidebarFooter,
  SidebarItem,
  SidebarNav,
  SidebarNavCell,
  SidebarNavRow,
  SidebarUser,
  ThemeRoot,
  ToastProvider,
  ToolbarOffsetContext,
  createTranslator,
  forbiddenReasonKey,
  safeUrl,
  useToast,
  type AdminKitClient,
  type IconName,
  type IconSource,
  type Locale,
  type ThemeMode,
} from '@admin-kit/ui'
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { BannersSection } from './banners-section'
import { EarlyAccessSection } from './early-access-section'
import { FeaturesSection } from './features-section'
import { FeedbackSection } from './feedback-section'
import { PeopleSection, type PeopleRenderers } from './people-section'
import { useAddons, type AddonId } from './use-addons'
import { WaitlistSection } from './waitlist-section'

export type Branding = {
  /** Shown in the sidebar. Default: `Admin Kit`. */
  appName?: string
  /** An image URL shown instead of the app's initial. */
  logoUrl?: string
  /** A CSS color for buttons, focus rings and links. */
  accent?: string
}

/** A page of the host's own, listed in the sidebar after the add-ons. */
export type AdminSection<Id extends string = string> = {
  /**
   * Unique. `waitlist`, `earlyAccess`, `features` and anything starting `kit-` are reserved.
   * `people`, `banners` and `feedback` are yours if you use them: the panel then leaves out
   * its own section of that name.
   */
  id: Id
  title: string
  icon?: IconSource
  /** A count or short text on the right of the sidebar entry. */
  badge?: string | number
  /** Rendered as a component of its own, so it may use hooks. */
  render: () => ReactNode
}

export type AdminPanelProps<Id extends string = string> = {
  /** From `createAdminKitClient()`. The panel talks to the backend only through it. */
  client: AdminKitClient
  branding?: Branding
  /** `es` or `en`. Default: `en`. */
  locale?: Locale
  /**
   * `system` (default) follows the visitor's color scheme; `light` and `dark`
   * force one for this panel only.
   */
  theme?: ThemeMode
  /** Where "Back to app" goes. Without it the button is not shown. */
  backHref?: string
  /** Where "Sign in" goes on the signed-out screen. Without it the button is not shown. */
  signInHref?: string
  /** The signed-in admin, shown at the bottom of the sidebar. Hidden below 900px. */
  user?: { name?: string; email: string }
  /**
   * The host's own sections. A section is not an authorization boundary: every
   * endpoint it calls must check for itself that the caller is an admin.
   */
  sections?: readonly AdminSection<Id>[]
  /**
   * The section to show, when the host keeps it (in its URL, say). An id that
   * is not in the sidebar shows the first section.
   */
  section?: NoInfer<Id> | AddonId
  /** Called when the user picks a section in the sidebar. */
  onSectionChange?: (id: NoInfer<Id> | AddonId) => void
  /**
   * Shows "Sign out" in the sidebar and on the "no admin access" screen. The
   * button is disabled while it runs; a rejection is reported in a toast.
   */
  onSignOut?: () => void | Promise<void>
  /** Your plans, subscriptions and business data in the People section. */
  people?: PeopleRenderers
}

const SECTION_ICON: Record<AddonId, IconName> = {
  waitlist: 'list-ordered',
  earlyAccess: 'flask-conical',
  features: 'sparkles',
  people: 'users',
  banners: 'megaphone',
  feedback: 'inbox',
}

const SECTION_TITLE = {
  waitlist: 'waitlist.title',
  earlyAccess: 'earlyAccess.title',
  features: 'features.title',
  people: 'people.title',
  banners: 'banners.title',
  feedback: 'feedback.title',
} as const satisfies Record<AddonId, string>

/** Below this width the sidebar becomes a top bar (see `PanelSidebar`). */
const NARROW = '(max-width: 899px)'
const SIDEBAR_OFFSET = 130

function useNarrow() {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(NARROW)
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

/** Renders a button as a real link: Base UI would otherwise mark the anchor `role=button`. */
const linkTo = (href: string) => (props: ComponentProps<'a'>) => {
  const { type: _type, role: _role, ...rest } = props as ComponentProps<'a'> & { type?: string }
  return <a {...rest} href={href} />
}

const SNIPPET = `betterAuth({
  plugins: [waitlist(), earlyAccess()],
})`

/**
 * Add-on ids a host section may not take. The ones in `HOST_MAY_OWN` are not among
 * them: hosts had sections of those ids before the add-ons existed, so theirs win.
 */
const RESERVED_IDS: readonly string[] = ['waitlist', 'earlyAccess', 'features']
const HOST_MAY_OWN: readonly string[] = ['people', 'banners', 'feedback']

/** Host ids must not collide with the add-ons' or with the kit's own, nor each other. */
function checkSectionIds(sections: readonly AdminSection[]) {
  const seen = new Set<string>()
  for (const { id } of sections) {
    if (RESERVED_IDS.includes(id) || id.startsWith('kit-'))
      throw new Error(`AdminPanel: the section id "${id}" is reserved`)
    if (seen.has(id)) throw new Error(`AdminPanel: the section id "${id}" is used twice`)
    seen.add(id)
  }
}

/** Calls `render` as a component of its own, so its hooks are safe. Key it by section id. */
function HostSection({ render }: { render: () => ReactNode }) {
  return render()
}

/** What an add-on's section shows when its backend could not be asked. */
function FailedSection({
  title,
  heading,
  description,
  retryLabel,
  retrying,
  onRetry,
}: {
  title: string
  heading: string
  description: string
  retryLabel: string
  retrying: boolean
  onRetry: () => void
}) {
  return (
    <PanelContent>
      <SectionHeader title={title} />
      <Card>
        <EmptyState
          icon="cloud-off"
          title={heading}
          description={description}
          action={
            <Button loading={retrying} onClick={onRetry}>
              {retryLabel}
            </Button>
          }
        />
      </Card>
    </PanelContent>
  )
}

/** Must be inside the panel's `ToastProvider`. */
function SignOutButton({
  onSignOut,
  label,
  failure,
  variant,
  size,
}: {
  onSignOut: () => void | Promise<void>
  label: string
  failure: string
  variant: 'ghost' | 'secondary'
  size?: 'sm'
}) {
  const toast = useToast()
  const [pending, setPending] = useState(false)
  const signOut = async () => {
    setPending(true)
    try {
      await onSignOut()
    } catch {
      toast({ tone: 'error', title: failure })
    } finally {
      setPending(false)
    }
  }
  return (
    <Button
      variant={variant}
      size={size}
      iconLeft="log-out"
      disabled={pending}
      onClick={() => void signOut()}
    >
      {label}
    </Button>
  )
}

/**
 * The admin panel: a sidebar with one section per add-on the backend has
 * installed, rendered from what the backend declares, followed by the host's
 * own `sections`. Mount it on any route; import `niway-admin-kit/admin.css`
 * once.
 */
export function AdminPanel<const Id extends string = never>({
  client,
  branding: brandingProp = {},
  locale = 'en',
  theme,
  backHref: backHrefProp,
  signInHref: signInHrefProp,
  user,
  sections = [],
  section: sectionProp,
  onSectionChange,
  onSignOut,
  people,
}: AdminPanelProps<Id>) {
  checkSectionIds(sections)
  // Unsafe URLs (`javascript:`, `data:`, protocol-relative) are ignored: the logo
  // falls back to the app's initial and the links are not shown.
  const backHref = safeUrl(backHrefProp)
  const signInHref = safeUrl(signInHrefProp)
  const branding = { ...brandingProp, logoUrl: safeUrl(brandingProp.logoUrl) }
  const t = useMemo(() => createTranslator(locale), [locale])
  const { state, retry, retryAddon, retrying } = useAddons(client)
  const narrow = useNarrow()
  const [picked, setPicked] = useState<Id | AddonId | null>(null)
  // A section named by the host replaces the user's pick, so that a host that
  // later drops it (a URL without one) is back at the first section.
  if (sectionProp !== undefined && picked !== null) setPicked(null)
  const [pendingCounts, setPendingCounts] = useState<Partial<Record<AddonId, number>>>({})

  const appName = branding.appName ?? 'Admin Kit'
  const hostOwned = new Set<string>(
    sections.map((section) => section.id).filter((id) => HOST_MAY_OWN.includes(id)),
  )
  const discovered = state.status === 'ready' ? state.addons : []
  const addons = discovered.filter((addon) => !hostOwned.has(addon.id))
  const ids: (Id | AddonId)[] = [...addons, ...sections].map((entry) => entry.id)
  const wanted = sectionProp ?? picked
  const activeId = ids.find((id) => id === wanted) ?? ids[0]
  const select = (id: Id | AddonId) => {
    // A host that names the section moves it itself.
    if (sectionProp === undefined) setPicked(id)
    onSectionChange?.(id)
  }
  // Without host sections there is nothing else to show, so one failed add-on
  // takes the whole screen. With them, it only takes its own section.
  const fatal = sections.length === 0 ? addons.find((addon) => 'error' in addon) : undefined

  const back = backHref ? (
    <Button
      variant="ghost"
      size="sm"
      iconLeft="arrow-left"
      nativeButton={false}
      render={linkTo(backHref)}
    >
      {t('panel.backToApp')}
    </Button>
  ) : null

  const signOut = (variant: 'ghost' | 'secondary', size?: 'sm') =>
    onSignOut ? (
      <SignOutButton
        onSignOut={onSignOut}
        label={t('panel.signOut')}
        failure={t('panel.signOutFailed')}
        variant={variant}
        size={size}
      />
    ) : null

  const backButton = backHref ? (
    <Button variant="secondary" nativeButton={false} render={linkTo(backHref)}>
      {t('panel.backToApp')}
    </Button>
  ) : null

  const screen = (
    icon: IconName,
    title: string,
    description: string,
    extra?: { code?: boolean; action?: ReactNode },
  ) => {
    const action =
      extra?.code || extra?.action ? (
        <>
          {extra.code ? <CodeBlock>{SNIPPET}</CodeBlock> : null}
          {extra.action}
        </>
      ) : undefined
    return (
      <MessageScreen header={<Brand name={appName} logoUrl={branding.logoUrl} />}>
        <EmptyState icon={icon} title={title} description={description} action={action} />
      </MessageScreen>
    )
  }

  let content: ReactNode = null
  if (state.status === 'loading') {
    content = <PanelSkeleton label={t('common.loading')} />
  } else if (state.status === 'blocked') {
    const reason = state.reason === 'forbidden' ? forbiddenReasonKey(state.policy) : null
    content =
      state.reason === 'unauthorized'
        ? screen('lock', t('panel.unauthorized.title'), t('panel.unauthorized.body'), {
            action: signInHref ? (
              <Button variant="primary" nativeButton={false} render={linkTo(signInHref)}>
                {t('panel.signIn')}
              </Button>
            ) : null,
          })
        : screen(
            'shield-off',
            t('panel.forbidden.title'),
            reason ? t(reason) : t('panel.forbidden.body', { app: appName }),
            {
              action:
                backHref || onSignOut ? (
                  <ButtonRow>
                    {backButton}
                    {signOut('secondary')}
                  </ButtonRow>
                ) : null,
            },
          )
  } else if (fatal && 'error' in fatal) {
    content = screen(
      'cloud-off',
      t('panel.error.title'),
      fatal.error.message || t('panel.error.body'),
      {
        action: (
          <Button variant="primary" onClick={retry}>
            {t('common.retry')}
          </Button>
        ),
      },
    )
  } else if (activeId === undefined && state.hidden > 0) {
    content = screen('shield-off', t('panel.noAccess.title'), t('panel.noAccess.body'), {
      action:
        backHref || onSignOut ? (
          <ButtonRow>
            {backButton}
            {signOut('secondary')}
          </ButtonRow>
        ) : null,
    })
  } else if (activeId === undefined) {
    content = screen('package', t('panel.noAddons.title'), t('panel.noAddons.body'), {
      code: true,
    })
  } else {
    const activeAddon = addons.find((addon) => addon.id === activeId)
    const addon = activeAddon && 'config' in activeAddon ? activeAddon : undefined
    // The People page grants early access through that add-on's own routes.
    const earlyAccess = addons.flatMap((entry) =>
      entry.id === 'earlyAccess' && 'config' in entry && client.earlyAccess
        ? [{ api: client.earlyAccess, config: entry.config }]
        : [],
    )[0]
    const failed = activeAddon && 'error' in activeAddon ? activeAddon : undefined
    const host = sections.find((entry) => entry.id === activeId)
    const items = [
      ...addons.map((entry) => {
        const count = 'error' in entry ? null : (pendingCounts[entry.id] ?? entry.pending)
        return (
          <SidebarItem
            key={entry.id}
            icon={SECTION_ICON[entry.id]}
            label={t(SECTION_TITLE[entry.id])}
            badge={count === null ? undefined : String(count)}
            active={entry.id === activeId}
            onClick={() => select(entry.id)}
          />
        )
      }),
      ...sections.map((entry) => (
        <SidebarItem
          key={entry.id}
          icon={entry.icon}
          label={entry.title}
          badge={entry.badge}
          active={entry.id === activeId}
          onClick={() => select(entry.id)}
        />
      )),
    ]
    const onPendingChange = (id: AddonId) => (pending: number) =>
      setPendingCounts((current) => ({ ...current, [id]: pending }))
    const signOutButton = signOut('ghost', 'sm')
    content = (
      <PanelLayout>
        <PanelSidebar>
          <Brand
            name={appName}
            logoUrl={branding.logoUrl}
            caption={narrow ? undefined : t('panel.admin')}
          />
          {narrow ? (
            <SidebarNav aria-label={t('panel.nav')}>
              <SidebarNavRow>
                {items.map((item) => (
                  <SidebarNavCell key={item.key}>{item}</SidebarNavCell>
                ))}
              </SidebarNavRow>
            </SidebarNav>
          ) : (
            <SidebarNav title={t('panel.nav')}>{items}</SidebarNav>
          )}
          <PanelSpacer />
          {(!narrow && user) || back || signOutButton ? (
            <SidebarFooter>
              {!narrow && user ? <SidebarUser name={user.name} email={user.email} /> : null}
              {back || signOutButton ? (
                <SidebarBackSlot>
                  {signOutButton ? (
                    // A wrapping row: side by side where both fit, else one under the other.
                    <ButtonRow>
                      {back}
                      {signOutButton}
                    </ButtonRow>
                  ) : (
                    back
                  )}
                </SidebarBackSlot>
              ) : null}
            </SidebarFooter>
          ) : null}
        </PanelSidebar>
        <ToolbarOffsetContext.Provider value={narrow ? 0 : SIDEBAR_OFFSET}>
          <PanelMain>
            {addon?.id === 'waitlist' && client.waitlist ? (
              <WaitlistSection
                key="waitlist"
                api={client.waitlist}
                config={addon.config}
                onPendingChange={onPendingChange('waitlist')}
              />
            ) : null}
            {addon?.id === 'earlyAccess' && client.earlyAccess ? (
              <EarlyAccessSection
                key="earlyAccess"
                api={client.earlyAccess}
                config={addon.config}
                onPendingChange={onPendingChange('earlyAccess')}
              />
            ) : null}
            {addon?.id === 'features' && client.features ? (
              <FeaturesSection key="features" api={client.features} config={addon.config} />
            ) : null}
            {addon?.id === 'banners' && client.banners ? (
              <BannersSection
                key="banners"
                api={client.banners}
                config={addon.config}
                {...(client.people && discovered.some((entry) => entry.id === 'people')
                  ? { people: client.people }
                  : {})}
              />
            ) : null}
            {addon?.id === 'people' && client.people ? (
              <PeopleSection
                key="people"
                api={client.people}
                config={addon.config}
                onPendingChange={onPendingChange('people')}
                {...(earlyAccess ? { earlyAccess } : {})}
                {...people}
              />
            ) : null}
            {addon?.id === 'feedback' && client.feedback ? (
              <FeedbackSection
                key="feedback"
                api={client.feedback}
                config={addon.config}
                onPendingChange={onPendingChange('feedback')}
              />
            ) : null}
            {failed ? (
              <FailedSection
                key={failed.id}
                title={t(SECTION_TITLE[failed.id])}
                heading={t('panel.sectionError.title')}
                description={failed.error.message || t('panel.error.body')}
                retryLabel={t('common.retry')}
                retrying={retrying.has(failed.id)}
                onRetry={() => void retryAddon(failed.id)}
              />
            ) : null}
            {host ? <HostSection key={host.id} render={host.render} /> : null}
          </PanelMain>
        </ToolbarOffsetContext.Provider>
      </PanelLayout>
    )
  }

  return (
    <AdminKitProvider client={client} locale={locale} accent={branding.accent} theme={theme}>
      <ThemeRoot accent={branding.accent} theme={theme} surface="glass">
        <ToastProvider closeLabel={t('common.close')}>{content}</ToastProvider>
      </ThemeRoot>
    </AdminKitProvider>
  )
}
