import {
  AdminKitProvider,
  Brand,
  Button,
  CodeBlock,
  EmptyState,
  MessageScreen,
  PanelLayout,
  PanelMain,
  PanelSidebar,
  PanelSkeleton,
  PanelSpacer,
  SidebarBackSlot,
  SidebarFooter,
  SidebarItem,
  SidebarNav,
  SidebarNavCell,
  SidebarNavRow,
  SidebarUser,
  ThemeRoot,
  ToastProvider,
  createTranslator,
  forbiddenReasonKey,
  safeUrl,
  type AdminKitClient,
  type IconName,
  type Locale,
  type ThemeMode,
} from '@admin-kit/ui'
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { EarlyAccessSection } from './early-access-section'
import { FeaturesSection } from './features-section'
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

export type AdminPanelProps = {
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
  /** The signed-in admin, shown at the bottom of the sidebar. */
  user?: { name?: string; email: string }
}

const SECTION_ICON: Record<AddonId, IconName> = {
  waitlist: 'list-ordered',
  earlyAccess: 'flask-conical',
  features: 'sparkles',
}

const SECTION_TITLE = {
  waitlist: 'waitlist.title',
  earlyAccess: 'earlyAccess.title',
  features: 'features.title',
} as const satisfies Record<AddonId, string>

/** Below this width the sidebar becomes a top bar (see `PanelSidebar`). */
const NARROW = '(max-width: 899px)'
const SIDEBAR_OFFSET = 116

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
 * The admin panel: a sidebar with one section per add-on the backend has
 * installed, rendered from what the backend declares. Mount it on any route;
 * import `@niway/admin-kit/admin.css` once.
 */
export function AdminPanel({
  client,
  branding: brandingProp = {},
  locale = 'en',
  theme,
  backHref: backHrefProp,
  signInHref: signInHrefProp,
  user,
}: AdminPanelProps) {
  // Unsafe URLs (`javascript:`, `data:`, protocol-relative) are ignored: the logo
  // falls back to the app's initial and the links are not shown.
  const backHref = safeUrl(backHrefProp)
  const signInHref = safeUrl(signInHrefProp)
  const branding = { ...brandingProp, logoUrl: safeUrl(brandingProp.logoUrl) }
  const t = useMemo(() => createTranslator(locale), [locale])
  const { state, retry } = useAddons(client)
  const narrow = useNarrow()
  const [section, setSection] = useState<AddonId | null>(null)
  const [pendingCounts, setPendingCounts] = useState<Partial<Record<AddonId, number>>>({})

  const appName = branding.appName ?? 'Admin Kit'
  const addons = state.status === 'ready' ? state.addons : []
  const active = addons.find((addon) => addon.id === section) ?? addons[0]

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

  const screen = (
    icon: IconName,
    title: string,
    description: string,
    extra?: { code?: boolean; action?: ReactNode },
  ) => (
    <MessageScreen header={<Brand name={appName} logoUrl={branding.logoUrl} />}>
      <EmptyState icon={icon} title={title} description={description} />
      {extra?.code ? <CodeBlock>{SNIPPET}</CodeBlock> : null}
      {extra?.action}
    </MessageScreen>
  )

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
              action: backHref ? (
                <Button variant="secondary" nativeButton={false} render={linkTo(backHref)}>
                  {t('panel.backToApp')}
                </Button>
              ) : null,
            },
          )
  } else if (state.status === 'error') {
    content = screen(
      'cloud-off',
      t('panel.error.title'),
      state.error.message || t('panel.error.body'),
      {
        action: (
          <Button variant="primary" onClick={retry}>
            {t('common.retry')}
          </Button>
        ),
      },
    )
  } else if (!active) {
    content = screen('package', t('panel.noAddons.title'), t('panel.noAddons.body'), {
      code: true,
    })
  } else {
    const items = addons.map((addon) => {
      const count = pendingCounts[addon.id] ?? addon.pending
      return (
        <SidebarItem
          key={addon.id}
          icon={SECTION_ICON[addon.id]}
          label={t(SECTION_TITLE[addon.id])}
          badge={count === null ? undefined : String(count)}
          active={addon.id === active.id}
          onClick={() => setSection(addon.id)}
        />
      )
    })
    const onPendingChange = (id: AddonId) => (pending: number) =>
      setPendingCounts((current) => ({ ...current, [id]: pending }))
    const toolbarOffset = narrow ? 0 : SIDEBAR_OFFSET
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
          {user || back ? (
            <SidebarFooter>
              {user ? <SidebarUser name={user.name} email={user.email} /> : null}
              {back ? <SidebarBackSlot>{back}</SidebarBackSlot> : null}
            </SidebarFooter>
          ) : null}
        </PanelSidebar>
        <PanelMain>
          {active.id === 'waitlist' && client.waitlist ? (
            <WaitlistSection
              key="waitlist"
              api={client.waitlist}
              config={active.config}
              toolbarOffset={toolbarOffset}
              onPendingChange={onPendingChange('waitlist')}
            />
          ) : null}
          {active.id === 'earlyAccess' && client.earlyAccess ? (
            <EarlyAccessSection
              key="earlyAccess"
              api={client.earlyAccess}
              config={active.config}
              toolbarOffset={toolbarOffset}
              onPendingChange={onPendingChange('earlyAccess')}
            />
          ) : null}
          {active.id === 'features' && client.features ? (
            <FeaturesSection key="features" api={client.features} config={active.config} />
          ) : null}
        </PanelMain>
      </PanelLayout>
    )
  }

  return (
    <AdminKitProvider client={client} locale={locale} accent={branding.accent} theme={theme}>
      <ThemeRoot accent={branding.accent} theme={theme}>
        <ToastProvider closeLabel={t('common.close')}>{content}</ToastProvider>
      </ThemeRoot>
    </AdminKitProvider>
  )
}
