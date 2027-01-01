import type { ApiError } from '@admin-kit/core/client'
import type {
  FeaturesApi,
  FeaturesConfig,
  FeatureStats,
  ListedFeature,
  ListedGrant,
} from '@admin-kit/features/client'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Cluster,
  Drawer,
  EmptyState,
  Grid,
  Input,
  ListRow,
  PanelContent,
  SectionHeader,
  Select,
  Skeleton,
  Stack,
  StatTile,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TableSkeleton,
  Text,
  Truncate,
  VisuallyHidden,
  useAdminKit,
  useToast,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { formatDate, formatShortDate } from './format'
import { allows } from './helpers'
import { PeoplePicker } from './people-picker'

export type FeaturesSectionProps = { api: FeaturesApi; config: FeaturesConfig }

const oneLine = { whiteSpace: 'nowrap' } as const
const keyCell = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  maxWidth: '100%',
} as const

const MODES = ['on', 'off', 'targeted'] as const
const PEOPLE_LIMIT = 100
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function FeaturesSection({ api, config }: FeaturesSectionProps) {
  const { t } = useAdminKit()
  const toast = useToast()

  const [rows, setRows] = useState<ListedFeature[] | null>(null)
  const [stats, setStats] = useState<FeatureStats | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [managing, setManaging] = useState<string | null>(null)

  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const load = useCallback(async () => {
    const id = ++requestId.current
    const [list, counts] = await Promise.all([api.list(), api.stats()])
    if (id !== requestId.current) return
    if (list.error) {
      setError(list.error)
      return
    }
    setError(null)
    setRows(list.data.features)
    if (counts.data) setStats(counts.data)
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  async function save(
    row: ListedFeature,
    patch: { mode?: ListedFeature['mode']; optInAllowed?: boolean },
  ) {
    const result = await api.setState({
      key: row.key,
      mode: patch.mode ?? row.mode,
      optInAllowed: patch.optInAllowed ?? row.optInAllowed,
    })
    if (result.error) {
      toast({ tone: 'error', title: t('features.toast.failed'), description: result.error.message })
    } else {
      toast({ tone: 'success', title: t('features.toast.saved', { key: row.key }) })
    }
    // Always re-read: after a failure this puts the controls back on the truth.
    await load()
  }

  const canConfigure = allows(config, 'features.configure')
  const dash = t('common.none')
  const modeOptions = MODES.filter((mode) => config.modes.includes(mode)).map((mode) => ({
    value: mode,
    label: t(`features.mode.${mode}`),
  }))

  return (
    <PanelContent>
      <SectionHeader title={t('features.title')} meta={t('features.meta')} />

      <Grid>
        <StatTile label={t('features.stats.total')} value={stats?.total ?? dash} />
        <StatTile label={t('features.stats.grants')} value={stats?.grants ?? dash} />
        <StatTile label={t('features.stats.optIns')} value={stats?.optIns ?? dash} />
      </Grid>

      {error ? (
        <Card>
          <EmptyState
            icon="cloud-off"
            title={t('panel.error.title')}
            description={error.message}
            action={<Button onClick={() => void load()}>{t('common.retry')}</Button>}
          />
        </Card>
      ) : rows === null ? (
        <TableSkeleton label={t('common.loading')} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title={t('features.empty.title')} description={t('features.empty.body')} />
        </Card>
      ) : (
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('features.col.feature')}</TableHeaderCell>
              <TableHeaderCell>{t('features.col.default')}</TableHeaderCell>
              <TableHeaderCell>{t('features.col.mode')}</TableHeaderCell>
              <TableHeaderCell>{t('features.col.optIn')}</TableHeaderCell>
              <TableHeaderCell>{t('features.col.grants')}</TableHeaderCell>
              <TableHeaderCell>{t('features.col.optIns')}</TableHeaderCell>
              <TableHeaderCell>
                <VisuallyHidden>{t('features.col.actions')}</VisuallyHidden>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell mono>
                  <span style={keyCell}>
                    <Truncate maxWidth={200} title={row.key}>
                      {row.key}
                    </Truncate>
                    {row.labs ? <Badge tone="accent">{t('features.labs')}</Badge> : null}
                  </span>
                </TableCell>
                <TableCell muted>
                  <span style={oneLine}>
                    {t(row.default ? 'features.default.on' : 'features.default.off')}
                  </span>
                </TableCell>
                <TableCell>
                  <Select
                    size="sm"
                    aria-label={t('features.modeFor', { key: row.key })}
                    value={row.mode}
                    options={modeOptions}
                    disabled={!canConfigure}
                    onValueChange={(mode) => {
                      if (mode !== row.mode) void save(row, { mode: mode as ListedFeature['mode'] })
                    }}
                  />
                </TableCell>
                <TableCell>
                  <Checkbox
                    aria-label={t('features.optInFor', { key: row.key })}
                    checked={row.optInAllowed}
                    disabled={!canConfigure || !row.labs}
                    onCheckedChange={(checked) => void save(row, { optInAllowed: checked })}
                  />
                </TableCell>
                <TableCell mono>{row.grants}</TableCell>
                <TableCell mono>{row.optIns}</TableCell>
                <TableCell>
                  <Button size="sm" variant="ghost" onClick={() => setManaging(row.key)}>
                    {t('features.manage')}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <PeopleDrawer
        api={api}
        canSearch={config.peopleSearch === true}
        canGrant={allows(config, 'features.grant')}
        canRevoke={allows(config, 'features.revoke')}
        featureKey={managing}
        onClose={() => setManaging(null)}
        onChanged={load}
      />
    </PanelContent>
  )
}

type PeopleDrawerProps = {
  api: FeaturesApi
  /** The backend can find people; without it the admin types an email. */
  canSearch: boolean
  canGrant: boolean
  canRevoke: boolean
  featureKey: string | null
  onClose: () => void
  /** Called after a grant or revoke so the counts in the table follow. */
  onChanged: () => Promise<void>
}

function PeopleDrawer({
  api,
  canSearch,
  canGrant,
  canRevoke,
  featureKey,
  onClose,
  onChanged,
}: PeopleDrawerProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const [people, setPeople] = useState<ListedGrant[] | null>(null)
  const [email, setEmail] = useState('')
  const [invalid, setInvalid] = useState(false)

  // `toast` and `t` change identity between renders; read them through a ref so
  // they never re-run the load or reset what the admin is typing.
  const notify = useRef({ toast, t })
  notify.current = { toast, t }

  const requestId = useRef(0)
  const loadPeople = useCallback(async () => {
    if (!featureKey) return
    const id = ++requestId.current
    const result = await api.grants(featureKey, { limit: PEOPLE_LIMIT })
    if (id !== requestId.current) return
    if (result.error) {
      const { toast: show, t: translate } = notify.current
      show({
        tone: 'error',
        title: translate('features.toast.failed'),
        description: result.error.message,
      })
      setPeople([])
      return
    }
    setPeople(result.data.grants)
  }, [api, featureKey])

  useEffect(() => {
    setPeople(null)
    setEmail('')
    setInvalid(false)
    void loadPeople()
  }, [loadPeople])

  /** Grants the feature and reloads the lists; false when the backend refused. */
  async function give(
    person: { userId: string } | { email: string },
    shownEmail: string,
  ): Promise<boolean> {
    if (!featureKey) return false
    const result = await api.grant({ key: featureKey, ...person })
    if (result.error) {
      toast({ tone: 'error', title: t('features.toast.failed'), description: result.error.message })
      return false
    }
    const values = { key: featureKey, email: shownEmail }
    toast({
      tone: 'success',
      title: t(
        result.data.changed ? 'features.toast.granted' : 'features.toast.alreadyGranted',
        values,
      ),
    })
    await Promise.all([loadPeople(), onChanged()])
    return true
  }

  async function grant(event: FormEvent) {
    event.preventDefault()
    if (!featureKey) return
    const value = email.trim()
    if (!EMAIL.test(value)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    if (await give({ email: value }, value)) setEmail('')
  }

  async function revoke(person: ListedGrant) {
    if (!featureKey) return
    const result = await api.revoke(featureKey, person.userId)
    if (result.error) {
      toast({ tone: 'error', title: t('features.toast.failed'), description: result.error.message })
    } else {
      toast({ tone: 'success', title: t('features.toast.revoked', { key: featureKey }) })
    }
    await Promise.all([loadPeople(), onChanged()])
  }

  return (
    <Drawer
      open={featureKey !== null}
      onOpenChange={(open) => !open && onClose()}
      title={featureKey ?? ''}
      description={t('features.drawer.description')}
    >
      <Stack gap="md">
        {!canGrant ? null : canSearch && featureKey ? (
          <PeoplePicker
            key={featureKey}
            api={api}
            current={people ?? []}
            onPick={async (person) => {
              await give({ userId: person.id }, person.email)
            }}
          />
        ) : (
          <form onSubmit={(event) => void grant(event)} noValidate>
            <Stack gap="sm">
              <Input
                type="email"
                aria-label={t('features.grant.label')}
                placeholder={t('features.grant.label')}
                value={email}
                aria-invalid={invalid || undefined}
                onChange={(event) => setEmail(event.target.value)}
              />
              {invalid ? (
                <Text small role="alert">
                  {t('features.grant.invalid')}
                </Text>
              ) : null}
              <Cluster gap="sm">
                <Button type="submit" variant="primary">
                  {t('features.grant.submit')}
                </Button>
              </Cluster>
            </Stack>
          </form>
        )}

        {people === null ? (
          <Stack gap="sm" aria-busy="true" aria-label={t('common.loading')}>
            <Skeleton height={28} />
            <Skeleton height={28} />
          </Stack>
        ) : people.length === 0 ? (
          <Text muted>{t('features.people.empty')}</Text>
        ) : (
          <div role="list" aria-label={t('features.people.list')}>
            {people.map((person) => {
              const email = person.user?.email ?? person.userId
              const fullDate = formatDate(person.createdAt, locale)
              return (
                <ListRow
                  key={person.id}
                  action={
                    /* An opt-in is the person's own choice: only an admin grant is revoked here. */
                    canRevoke && person.source === 'granted' ? (
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={t('features.revokePerson', { email })}
                        onClick={() => void revoke(person)}
                      >
                        {t('features.revoke')}
                      </Button>
                    ) : null
                  }
                >
                  <Text small mono>
                    {email}
                  </Text>
                  <Cluster gap="sm">
                    <Badge tone={person.source === 'granted' ? 'accent' : 'neutral'}>
                      {t(`features.source.${person.source}`)}
                    </Badge>
                    <Text small muted title={fullDate ?? undefined}>
                      {formatShortDate(person.createdAt, locale) ?? ''}
                    </Text>
                  </Cluster>
                </ListRow>
              )
            })}
          </div>
        )}
      </Stack>
    </Drawer>
  )
}
