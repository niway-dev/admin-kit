import {
  AdminKitProvider,
  Button,
  Card,
  Cluster,
  EmptyState,
  Heading,
  Logo,
  Page,
  Skeleton,
  Stack,
  TabPanel,
  Tabs,
  ThemeRoot,
  ToastProvider,
  createTranslator,
  forbiddenReasonKey,
  type AdminKitClient,
  type Locale,
} from '@admin-kit/ui'
import { useMemo, useState } from 'react'
import { FeaturesSection } from './features-section'
import { useAddons } from './use-addons'
import { WaitlistSection } from './waitlist-section'

export type Branding = {
  /** Shown in the header. Default: `Admin Kit`. */
  appName?: string
  /** An image URL shown before the name. */
  logoUrl?: string
  /** A CSS color for buttons, focus rings and selection. */
  accent?: string
}

export type AdminPanelProps = {
  /** From `createAdminKitClient()`. The panel talks to the backend only through it. */
  client: AdminKitClient
  branding?: Branding
  /** `es` or `en`. Default: `en`. */
  locale?: Locale
}

/**
 * The admin panel: one section per add-on the backend has installed, rendered
 * from what the backend declares. Mount it on any route; import
 * `@niway/admin-kit/admin.css` once.
 */
export function AdminPanel({ client, branding = {}, locale = 'en' }: AdminPanelProps) {
  const t = useMemo(() => createTranslator(locale), [locale])
  const { state, retry } = useAddons(client)
  const [section, setSection] = useState<string | null>(null)

  const addons = state.status === 'ready' ? state.addons : []
  const active = section ?? addons[0]?.id ?? ''

  return (
    <AdminKitProvider client={client} locale={locale} accent={branding.accent}>
      <ThemeRoot accent={branding.accent}>
        <ToastProvider closeLabel={t('common.close')}>
          <Page>
            <Stack gap="xl">
              <Cluster gap="md" role="banner">
                {branding.logoUrl ? <Logo src={branding.logoUrl} /> : null}
                <Heading level={1}>{branding.appName ?? 'Admin Kit'}</Heading>
              </Cluster>

              {state.status === 'loading' ? (
                <Stack aria-busy="true" aria-label={t('common.loading')}>
                  <Skeleton height={36} width={240} />
                  <Skeleton height={120} />
                </Stack>
              ) : null}

              {state.status === 'blocked' ? (
                <Card>
                  <EmptyState
                    title={t(
                      state.reason === 'unauthorized'
                        ? 'panel.unauthorized.title'
                        : 'panel.forbidden.title',
                    )}
                    description={t(
                      state.reason === 'unauthorized'
                        ? 'panel.unauthorized.body'
                        : (forbiddenReasonKey(state.policy) ?? 'panel.forbidden.body'),
                    )}
                  />
                </Card>
              ) : null}

              {state.status === 'error' ? (
                <Card>
                  <EmptyState
                    title={t('panel.error.title')}
                    description={state.error.message}
                    action={<Button onClick={retry}>{t('common.retry')}</Button>}
                  />
                </Card>
              ) : null}

              {state.status === 'ready' && addons.length === 0 ? (
                <Card>
                  <EmptyState
                    title={t('panel.noAddons.title')}
                    description={t('panel.noAddons.body')}
                  />
                </Card>
              ) : null}

              {state.status === 'ready' && addons.length > 0 ? (
                <Tabs
                  value={active}
                  onValueChange={setSection}
                  aria-label={t('panel.nav')}
                  items={addons.map((addon) => ({
                    value: addon.id,
                    label: t(addon.id === 'waitlist' ? 'waitlist.title' : 'features.title'),
                  }))}
                >
                  {addons.map((addon) => (
                    <TabPanel key={addon.id} value={addon.id}>
                      {addon.id === 'waitlist' && client.waitlist ? (
                        <WaitlistSection api={client.waitlist} config={addon.config} />
                      ) : null}
                      {addon.id === 'features' && client.features ? (
                        <FeaturesSection api={client.features} config={addon.config} />
                      ) : null}
                    </TabPanel>
                  ))}
                </Tabs>
              ) : null}
            </Stack>
          </Page>
        </ToastProvider>
      </ThemeRoot>
    </AdminKitProvider>
  )
}
