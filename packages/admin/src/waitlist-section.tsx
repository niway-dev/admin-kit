import type { ApiError } from '@admin-kit/core/client'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ButtonRow,
  Cluster,
  DataTable,
  Drawer,
  DrawerBody,
  EmptyState,
  ErrorText,
  FieldRow,
  FilterBar,
  FilterField,
  FilterSpacer,
  FilterText,
  IconButton,
  Input,
  PanelContent,
  SectionHeader,
  Select,
  StatTile,
  Tabs,
  TileRow,
  Toolbar,
  ToolbarCount,
  ToolbarSeparator,
  useAdminKit,
  useToast,
  type DataTableColumn,
  type DataTableSort,
  type IconSource,
} from '@admin-kit/ui'
import type { WaitlistApi, WaitlistConfig, WaitlistStats } from '@admin-kit/waitlist/client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDate, formatField, formatShortDate, type CellValue } from './format'
import {
  allows,
  STATUS_TONE,
  actionIcon,
  downloadText,
  languageName,
  toCsv,
  inBatches,
  mergeDecisions,
  mergeResults,
  unique,
  type Selecting,
} from './helpers'
import { WaitlistRanking } from './waitlist-ranking'

const PAGE_SIZE = 25
const EXPORT_PAGE = 200
const oneLine = { whiteSpace: 'nowrap' } as const
/** Stops an export of a runaway list; 10,000 rows is far past what a waitlist export is for. */
const EXPORT_MAX_PAGES = 50
const ALL = 'all'

type Row = {
  id: string
  email: string
  status: string
  position: number
  source: string | null
  locale: string | null
  createdAt: string | Date
  decidedAt: string | Date | null
  lastHookName?: string | null
  lastHookStatus?: string | null
  lastHookError?: string | null
} & Record<string, unknown>

/** What the confirm dialog is about to do, and to whom. */
type Pending =
  | { kind: 'approve' | 'reject'; rows: Row[] }
  | { kind: 'action'; actionId: string; label: string; rows: Row[] }

// The quote is a variable so the built JS holds no literal import specifier
// of this package (a test checks every specifier the bundle imports).
const Q = "'"
const EMBED_SNIPPET = [
  `import { AdminKitProvider, WaitlistForm } from ${Q}niway-admin-kit/react${Q}`,
  `import ${Q}niway-admin-kit/admin.css${Q}`,
  '',
  '<AdminKitProvider client={client}>',
  '  <WaitlistForm />',
  '</AdminKitProvider>',
].join('\n')

export type WaitlistSectionProps = {
  api: WaitlistApi
  config: WaitlistConfig
  /** Called with the number of pending entries whenever the counts load. */
  onPendingChange?: (pending: number) => void
}

export function WaitlistSection({ api: baseApi, config, onPendingChange }: WaitlistSectionProps) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const api = baseApi as unknown as WaitlistApi<Row>

  const [view, setView] = useState<'queue' | 'ranking'>('queue')
  const [status, setStatus] = useState(ALL)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [source, setSource] = useState(ALL)
  const [language, setLanguage] = useState(ALL)
  const [sort, setSort] = useState<DataTableSort>({ by: 'position', direction: 'desc' })
  const [offset, setOffset] = useState(0)

  const [rows, setRows] = useState<Row[] | null>(null)
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<WaitlistStats | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [selected, setSelected] = useState<Map<string, Row>>(new Map())
  const [detailId, setDetailId] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [exporting, setExporting] = useState(false)
  // The values the filters offer, learned from the newest entries: the backend
  // has no call that lists them.
  const [facets, setFacets] = useState({
    sources: [] as string[],
    locales: [] as string[],
    week: 0,
  })

  // Typing in the search box must not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const notifyPending = useRef(onPendingChange)
  notifyPending.current = onPendingChange

  const query = useCallback(
    (extra: { limit: number; offset: number }) =>
      ({
        status: status === ALL ? undefined : status,
        search: search || undefined,
        source: source === ALL ? undefined : source,
        locale: language === ALL ? undefined : language,
        sortBy: sort.by,
        sortDirection: sort.direction,
        ...extra,
      }) as Parameters<typeof api.list>[0],
    [status, search, source, language, sort],
  )

  // Only the latest request may write state; a slow earlier one is dropped.
  const requestId = useRef(0)
  const load = useCallback(async () => {
    const id = ++requestId.current
    const [list, counts] = await Promise.all([
      api.list(query({ limit: PAGE_SIZE, offset })),
      api.stats(),
    ])
    if (id !== requestId.current) return
    if (list.error) {
      setError(list.error)
      return
    }
    setError(null)
    setRows(list.data.entries)
    setTotal(list.data.total)
    if (counts.data) {
      setStats(counts.data)
      notifyPending.current?.(counts.data.pending ?? 0)
    }
  }, [api, query, offset])

  useEffect(() => {
    void load()
  }, [load])

  const facetRequest = useRef(0)
  const loadFacets = useCallback(async () => {
    const id = ++facetRequest.current
    const result = await api.list({
      sortBy: 'createdAt',
      sortDirection: 'desc',
      limit: EXPORT_PAGE,
    } as Parameters<typeof api.list>[0])
    if (id !== facetRequest.current || !result.data) return
    const weekAgo = Date.now() - 7 * 86_400_000
    const entries = result.data.entries
    setFacets({
      sources: unique(entries.map((entry) => entry.source)),
      locales: unique(entries.map((entry) => entry.locale)),
      week: entries.filter((entry) => new Date(entry.createdAt).getTime() > weekAgo).length,
    })
  }, [api])

  useEffect(() => {
    void loadFacets()
  }, [loadFacets])

  const fields = config.fields
  const rowActions = config.actions
  const bulkActions = rowActions.filter((action) => action.bulk)
  const canDecide = allows(config, 'waitlist.decide')
  const canRetry = allows(config, 'waitlist.retry')
  const selectable = canDecide || bulkActions.length > 0
  const selecting: Selecting<Row> = selectable
    ? {
        selection: selected,
        onSelectionChange: setSelected,
        rowLabel: (row: Row) => row.email,
      }
    : {}

  const statusLabel = (value: string) => {
    const key = `status.${value}`
    return (STATUS_KEYS as readonly string[]).includes(key)
      ? t(key as (typeof STATUS_KEYS)[number])
      : value
  }

  function changeFilter(apply: () => void) {
    apply()
    setOffset(0)
    setSelected(new Map())
  }

  function clearFilters() {
    setSearchInput('')
    setSearch('')
    setSource(ALL)
    setLanguage(ALL)
    setStatus(ALL)
    setOffset(0)
    setSelected(new Map())
  }

  async function refresh() {
    await Promise.all([load(), loadFacets()])
  }

  async function run(request: Pending) {
    const ids = request.rows.map((row) => row.id)
    try {
      if (request.kind === 'action') {
        const { actionId } = request
        const result = await inBatches(
          ids,
          config.maxBatchSize,
          (part) => api.runAction(actionId, part),
          mergeResults,
        )
        if (result.error) {
          toast({
            tone: 'error',
            title: t('common.requestFailed'),
            description: result.error.message,
          })
        }
        if (!result.data) return
        const failed = result.data.results.filter((item) => !item.ok)
        const ok = result.data.results.length - failed.length
        if (ok > 0) {
          toast({
            tone: 'success',
            title: t('waitlist.toast.actionOk', { action: request.label, count: ok }),
          })
        }
        if (failed.length > 0) {
          toast({
            tone: 'error',
            title: t('waitlist.toast.actionFailed', {
              action: request.label,
              count: failed.length,
            }),
            description: failed[0]?.error,
          })
        }
      } else {
        const call = request.kind === 'approve' ? api.bulkApprove : api.bulkReject
        const result = await inBatches(ids, config.maxBatchSize, call, mergeDecisions)
        if (result.error) {
          toast({
            tone: 'error',
            title: t('common.requestFailed'),
            description: result.error.message,
          })
        }
        if (!result.data) return
        const { updated, skipped, notFound } = result.data
        if (updated.length > 0) {
          const single = ids.length === 1 ? request.rows[0] : undefined
          const approved = request.kind === 'approve'
          toast({
            tone: approved ? 'success' : 'info',
            title: single
              ? t(approved ? 'waitlist.toast.approvedOne' : 'waitlist.toast.rejectedOne', {
                  email: single.email,
                })
              : t(approved ? 'waitlist.toast.approved' : 'waitlist.toast.rejected', {
                  count: updated.length,
                }),
          })
        }
        warnHookFailures(result.data.hookFailures)
        if (skipped.length > 0) {
          toast({
            tone: 'warning',
            title: t('common.skippedNotPending', { count: skipped.length }),
          })
        }
        if (notFound.length > 0) {
          toast({ tone: 'error', title: t('common.notFound', { count: notFound.length }) })
        }
      }
    } finally {
      setSelected(new Map())
      setDetailId(null)
      await refresh()
    }
  }

  /** The transition was saved, but its hook failed: say so, so the operator can retry. */
  function warnHookFailures(failures: { hook: string; error: string }[] | undefined) {
    if (!failures || failures.length === 0) return
    const [first] = failures
    if (failures.length === 1 && first) {
      toast({
        tone: 'warning',
        title: t('common.hookFailedOne', { hook: first.hook }),
        description: first.error,
      })
    } else {
      toast({
        tone: 'warning',
        title: t('common.hookFailedMany', { count: failures.length }),
        description: first?.error,
      })
    }
  }

  async function approveOne(row: Row) {
    const result = await api.approve(row.id)
    if (result.error) {
      toast({ tone: 'error', title: t('common.requestFailed'), description: result.error.message })
    } else {
      toast({ tone: 'success', title: t('waitlist.toast.approvedOne', { email: row.email }) })
      const { hookError } = result.data
      if (hookError) warnHookFailures([{ hook: 'onApprove', error: hookError }])
    }
    await refresh()
  }

  async function retryHook(row: Row) {
    const result = await api.retryHook([row.id])
    if (result.error) {
      toast({ tone: 'error', title: t('common.requestFailed'), description: result.error.message })
    } else {
      const [item] = result.data.results
      const hook = item?.hook ?? row.lastHookName ?? ''
      if (item?.ok) toast({ tone: 'success', title: t('common.hookRetried', { hook }) })
      else {
        toast({
          tone: 'error',
          title: t('common.hookRetryFailed', { hook }),
          description: item?.error,
        })
      }
    }
    await refresh()
  }

  async function exportCsv() {
    setExporting(true)
    try {
      const all: Row[] = []
      for (let page = 0; page < EXPORT_MAX_PAGES; page++) {
        const result = await api.list(query({ limit: EXPORT_PAGE, offset: page * EXPORT_PAGE }))
        if (result.error) throw new Error(result.error.message)
        all.push(...result.data.entries)
        if (all.length >= result.data.total || result.data.entries.length === 0) break
      }
      const header = [
        t('waitlist.col.email'),
        t('waitlist.col.status'),
        t('waitlist.col.position'),
        ...fields.map((field) => field.label),
        t('waitlist.col.source'),
        t('waitlist.col.locale'),
        t('waitlist.col.createdAt'),
        t('waitlist.col.decidedAt'),
      ]
      const body = all.map((row) => [
        row.email,
        row.status,
        row.position,
        ...fields.map((field) => row[field.name]),
        row.source,
        row.locale,
        toIso(row.createdAt),
        toIso(row.decidedAt),
      ])
      downloadText(`waitlist-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(header, body))
      toast({ tone: 'success', title: t('waitlist.exported', { count: all.length }) })
    } catch (cause) {
      toast({
        tone: 'error',
        title: t('waitlist.exportFailed'),
        description: cause instanceof Error ? cause.message : undefined,
      })
    } finally {
      setExporting(false)
    }
  }

  async function copyEmbed() {
    try {
      await navigator.clipboard.writeText(EMBED_SNIPPET)
      toast({ tone: 'success', title: t('waitlist.empty.copied') })
    } catch {
      toast({ tone: 'error', title: t('common.requestFailed') })
    }
  }

  const labels = { yes: t('common.yes'), no: t('common.no') }
  const dash = t('common.none')
  const hasFilters = status !== ALL || search !== '' || source !== ALL || language !== ALL
  const detail = detailId ? (rows?.find((row) => row.id === detailId) ?? null) : null

  const copy = useMemo(() => {
    if (!pending) return null
    const n = pending.rows.length
    const first = pending.rows[0]
    const email = first?.email ?? ''
    if (pending.kind === 'action') {
      const label = pending.label
      const icon = actionIcon(pending.actionId)
      return n === 1
        ? {
            title: t('waitlist.confirm.action.title', { action: label }),
            body: t('waitlist.confirm.action.body', { action: label, email }),
            icon,
            tone: 'default' as const,
            label,
          }
        : {
            title: t(
              n === 1
                ? 'waitlist.confirm.bulk.action.titleOne'
                : 'waitlist.confirm.bulk.action.title',
              { action: label, count: n },
            ),
            body: t('waitlist.confirm.bulk.action.body'),
            icon,
            tone: 'accent' as const,
            label,
          }
    }
    const kind = pending.kind
    if (kind === 'reject' && n === 1) {
      return {
        title: t('waitlist.confirm.reject.title'),
        body: t('waitlist.confirm.reject.body', { email }),
        icon: 'user-x' as IconSource,
        tone: 'danger' as const,
        label: t('waitlist.reject'),
      }
    }
    const ok = pending.rows.filter((row) => row.status === 'pending').length
    const skipped = n - ok
    return {
      title: t(
        n === 1 ? `waitlist.confirm.bulk.${kind}.titleOne` : `waitlist.confirm.bulk.${kind}.title`,
        { count: n },
      ),
      body:
        skipped > 0
          ? t(`waitlist.confirm.bulk.${kind}.partial`, { ok, skipped })
          : t(`waitlist.confirm.bulk.${kind}.body`),
      icon: (kind === 'reject' ? 'user-x' : 'check') as IconSource,
      tone: kind === 'reject' ? ('danger' as const) : ('accent' as const),
      label: t(kind === 'reject' ? 'waitlist.reject' : 'waitlist.approve'),
    }
  }, [pending, t])

  const columns: DataTableColumn<Row>[] = [
    {
      id: 'email',
      header: t('waitlist.col.email'),
      sortable: true,
      mono: true,
      cell: (row) => <span style={oneLine}>{row.email || dash}</span>,
    },
    {
      id: 'status',
      header: t('waitlist.col.status'),
      sortable: true,
      cell: (row) => (
        <span style={oneLine}>
          <Badge dot tone={STATUS_TONE[row.status] ?? 'neutral'}>
            {statusLabel(row.status)}
          </Badge>
          {row.lastHookStatus === 'failed' ? (
            <>
              {' '}
              <Badge tone="danger" icon="triangle-alert">
                {t('common.hookFailed')}
              </Badge>
            </>
          ) : null}
        </span>
      ),
    },
    {
      id: 'position',
      header: t('waitlist.col.position'),
      sortable: true,
      mono: true,
      muted: true,
      cell: (row) => <span style={oneLine}>{`#${row.position}`}</span>,
    },
    ...fields.map((field): DataTableColumn<Row> => ({
      id: field.name,
      header: field.label,
      sortable: true,
      // An empty number cell shows a dash, which is not set in the mono face.
      mono: (row) => field.type === 'number' && row[field.name] != null,
      muted: field.type === 'number',
      cell: (row) => (
        <span style={oneLine}>
          {formatField(field, row[field.name] as CellValue, locale, labels) ?? dash}
        </span>
      ),
    })),
    {
      id: 'source',
      header: t('waitlist.col.source'),
      sortable: true,
      muted: true,
      cell: (row) => <span style={oneLine}>{row.source || dash}</span>,
    },
    {
      id: 'locale',
      header: t('waitlist.col.locale'),
      sortable: true,
      mono: true,
      muted: true,
      cell: (row) => <span style={oneLine}>{row.locale ? row.locale.toUpperCase() : dash}</span>,
    },
    {
      id: 'createdAt',
      header: t('waitlist.col.createdAt'),
      sortable: true,
      muted: true,
      cell: (row) => <span style={oneLine}>{formatShortDate(row.createdAt, locale) ?? dash}</span>,
    },
  ]

  const sourceOptions = [
    { value: ALL, label: t('waitlist.filter.allSources') },
    ...unique([...facets.sources, source === ALL ? null : source]).map((value) => ({
      value,
      label: value,
    })),
  ]
  const localeOptions = [
    { value: ALL, label: t('waitlist.filter.allLocales') },
    ...unique([...facets.locales, language === ALL ? null : language]).map((value) => ({
      value,
      label: languageName(value, locale),
    })),
  ]

  const tiles = [
    { value: ALL, label: t('waitlist.stats.total'), tone: 'neutral' as const, count: stats?.total },
    ...config.statuses.map((value) => ({
      value,
      label: statusLabel(value),
      tone: STATUS_TONE[value] ?? ('neutral' as const),
      count: stats ? (stats[value as keyof WaitlistStats] ?? 0) : undefined,
    })),
  ]

  const empty = stats !== null && stats.total === 0 && rows !== null && !error
  const people = stats?.total ?? 0
  const meta =
    stats === null
      ? undefined
      : t(people === 1 ? 'waitlist.metaOne' : 'waitlist.meta', {
          total: people,
          week: facets.week >= EXPORT_PAGE ? `${EXPORT_PAGE}+` : facets.week,
        })

  const rowButtons = (row: Row) => (
    <>
      {canDecide && row.status === 'pending' ? (
        <>
          <IconButton
            icon="check"
            label={t('waitlist.approve')}
            size="sm"
            onClick={() => void approveOne(row)}
          />
          <IconButton
            icon="x"
            label={t('waitlist.reject')}
            size="sm"
            onClick={() => setPending({ kind: 'reject', rows: [row] })}
          />
        </>
      ) : null}
      {rowActions.map((action) => (
        <IconButton
          key={action.id}
          icon={actionIcon(action.id)}
          label={action.label}
          size="sm"
          onClick={() =>
            setPending({ kind: 'action', actionId: action.id, label: action.label, rows: [row] })
          }
        />
      ))}
    </>
  )

  return (
    <PanelContent>
      <SectionHeader
        title={t('waitlist.title')}
        meta={meta}
        actions={
          view === 'queue' ? (
            <Button
              variant="secondary"
              size="sm"
              iconLeft="download"
              loading={exporting}
              onClick={() => void exportCsv()}
            >
              {t('waitlist.export')}
            </Button>
          ) : undefined
        }
      />

      {config.referrals ? (
        <Tabs
          value={view}
          onValueChange={(next) => {
            setView(next)
            setSelected(new Map())
            setDetailId(null)
          }}
          items={[
            { value: 'queue', label: t('waitlist.view.queue') },
            { value: 'ranking', label: t('waitlist.view.ranking') },
          ]}
          aria-label={t('waitlist.view')}
        />
      ) : null}

      {view === 'ranking' ? (
        <WaitlistRanking api={baseApi} />
      ) : error ? (
        <Card>
          <EmptyState
            icon="cloud-off"
            title={t('panel.sectionError.title')}
            description={error.message}
            action={<Button onClick={() => void load()}>{t('common.retry')}</Button>}
          />
        </Card>
      ) : empty ? (
        <Card>
          <EmptyState
            icon="list-ordered"
            title={t('waitlist.empty.title')}
            description={t('waitlist.empty.body')}
            action={
              <Button variant="secondary" iconLeft="code" onClick={() => void copyEmbed()}>
                {t('waitlist.empty.copy')}
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <TileRow role="group" aria-label={t('waitlist.filterByStatus')}>
            {tiles.map((tile) => (
              <StatTile
                key={tile.value}
                label={tile.label}
                value={tile.count ?? dash}
                tone={tile.tone}
                selected={status === tile.value}
                onClick={() => changeFilter(() => setStatus(tile.value))}
              />
            ))}
          </TileRow>

          <FilterBar>
            <FilterField width={270}>
              <Input
                size="sm"
                type="search"
                iconLeft="search"
                aria-label={t('waitlist.search')}
                placeholder={t('waitlist.search')}
                value={searchInput}
                onChange={(event) => {
                  setSearchInput(event.target.value)
                  setSelected(new Map())
                }}
              />
            </FilterField>
            <FilterField width={164}>
              <Select
                size="sm"
                aria-label={t('waitlist.filter.source')}
                value={source}
                options={sourceOptions}
                onValueChange={(value) => changeFilter(() => setSource(value))}
              />
            </FilterField>
            <FilterField width={176}>
              <Select
                size="sm"
                aria-label={t('waitlist.filter.locale')}
                value={language}
                options={localeOptions}
                onValueChange={(value) => changeFilter(() => setLanguage(value))}
              />
            </FilterField>
            <FilterSpacer />
            <FilterText role="status">
              {t(total === 1 ? 'common.result' : 'common.results', { count: total })}
            </FilterText>
            {hasFilters ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                {t('common.clearFilters')}
              </Button>
            ) : null}
          </FilterBar>

          <DataTable
            aria-label={t('waitlist.title')}
            rows={rows}
            columns={columns}
            sort={sort}
            onSortChange={(next) => {
              setSort(next)
              setOffset(0)
            }}
            page={{ offset, limit: PAGE_SIZE, total }}
            onPageChange={setOffset}
            {...selecting}
            onRowClick={(row) => setDetailId(row.id)}
            rowActions={canDecide || rowActions.length > 0 ? rowButtons : undefined}
            empty={
              <EmptyState
                compact
                icon="search-x"
                title={t('waitlist.noMatches.title')}
                description={t('waitlist.noMatches.body')}
                action={
                  <Button variant="secondary" size="sm" onClick={clearFilters}>
                    {t('common.clearFilters')}
                  </Button>
                }
              />
            }
          />
        </>
      )}

      {selected.size > 0 ? (
        <Toolbar label={t('common.bulkActions')}>
          <ToolbarCount count={selected.size} label={t('common.selected')} />
          {canDecide ? (
            <>
              <Button
                variant="primary"
                size="sm"
                iconLeft="check"
                onClick={() => setPending({ kind: 'approve', rows: [...selected.values()] })}
              >
                {t('waitlist.approve')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                iconLeft="x"
                onClick={() => setPending({ kind: 'reject', rows: [...selected.values()] })}
              >
                {t('waitlist.reject')}
              </Button>
            </>
          ) : null}
          {bulkActions.map((action) => (
            <Button
              key={action.id}
              variant="secondary"
              size="sm"
              iconLeft={actionIcon(action.id)}
              onClick={() =>
                setPending({
                  kind: 'action',
                  actionId: action.id,
                  label: action.label,
                  rows: [...selected.values()],
                })
              }
            >
              {action.label}
            </Button>
          ))}
          <ToolbarSeparator />
          <IconButton
            icon="x"
            size="sm"
            label={t('common.clearSelection')}
            onClick={() => setSelected(new Map())}
          />
        </Toolbar>
      ) : null}

      <Drawer
        open={detail !== null}
        onOpenChange={(open) => !open && setDetailId(null)}
        title={detail?.email ?? ''}
        description={
          detail
            ? t('waitlist.drawer.position', {
                position: detail.position,
                date: formatShortDate(detail.createdAt, locale) ?? dash,
              })
            : undefined
        }
        closeLabel={t('common.close')}
        width={440}
      >
        {detail ? (
          <DrawerBody>
            <Cluster gap="sm">
              <Badge dot tone={STATUS_TONE[detail.status] ?? 'neutral'}>
                {statusLabel(detail.status)}
              </Badge>
              {detail.lastHookStatus === 'failed' ? (
                <Badge tone="danger" icon="triangle-alert">
                  {t('common.hookFailed')}
                </Badge>
              ) : null}
            </Cluster>
            <div>
              <FieldRow mono label={t('waitlist.field.email')}>
                {detail.email}
              </FieldRow>
              <FieldRow mono label={t('waitlist.field.position')}>
                #{detail.position}
              </FieldRow>
              {fields.map((field) => (
                <FieldRow key={field.name} mono={field.type === 'number'} label={field.label}>
                  {formatField(field, detail[field.name] as CellValue, locale, labels) ?? dash}
                </FieldRow>
              ))}
              <FieldRow label={t('waitlist.field.source')}>{detail.source ?? dash}</FieldRow>
              <FieldRow mono label={t('waitlist.field.locale')}>
                {detail.locale ? detail.locale.toUpperCase() : dash}
              </FieldRow>
              <FieldRow label={t('waitlist.field.createdAt')}>
                {formatDate(detail.createdAt, locale) ?? dash}
              </FieldRow>
              <FieldRow label={t('waitlist.field.decidedAt')}>
                {formatDate(detail.decidedAt, locale) ?? dash}
              </FieldRow>
              {detail.lastHookName ? (
                <FieldRow label={t('common.lastHook')}>
                  {detail.lastHookStatus === 'failed' ? (
                    <ErrorText>
                      {`${detail.lastHookName}: ${detail.lastHookError ?? t('common.hookFailed')}`}
                    </ErrorText>
                  ) : (
                    detail.lastHookName
                  )}
                </FieldRow>
              ) : null}
            </div>
            <ButtonRow>
              {canDecide && detail.status === 'pending' ? (
                <>
                  <Button
                    variant="primary"
                    iconLeft="check"
                    onClick={() => void approveOne(detail)}
                  >
                    {t('waitlist.approve')}
                  </Button>
                  <Button
                    variant="secondary"
                    iconLeft="x"
                    onClick={() => setPending({ kind: 'reject', rows: [detail] })}
                  >
                    {t('waitlist.reject')}
                  </Button>
                </>
              ) : null}
              {canRetry && detail.lastHookStatus === 'failed' ? (
                <Button
                  variant="secondary"
                  iconLeft="refresh-cw"
                  onClick={() => void retryHook(detail)}
                >
                  {t('common.retryHook')}
                </Button>
              ) : null}
              {rowActions.map((action) => (
                <Button
                  key={action.id}
                  variant="ghost"
                  iconLeft={actionIcon(action.id)}
                  onClick={() =>
                    setPending({
                      kind: 'action',
                      actionId: action.id,
                      label: action.label,
                      rows: [detail],
                    })
                  }
                >
                  {action.label}
                </Button>
              ))}
            </ButtonRow>
          </DrawerBody>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={copy?.title ?? ''}
        description={copy?.body}
        icon={copy?.icon}
        tone={copy?.tone ?? 'default'}
        confirmLabel={copy?.label ?? ''}
        cancelLabel={t('common.cancel')}
        closeLabel={t('common.close')}
        onConfirm={() => (pending ? run(pending) : undefined)}
      />
    </PanelContent>
  )
}

const STATUS_KEYS = [
  'status.pending',
  'status.approved',
  'status.rejected',
  'status.completed',
  'status.revoked',
] as const

const toIso = (value: string | Date | null) =>
  value === null ? '' : value instanceof Date ? value.toISOString() : value
