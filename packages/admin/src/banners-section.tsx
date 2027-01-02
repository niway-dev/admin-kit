import type { Banner, BannerContent, BannersApi, BannersConfig } from '@admin-kit/banners/client'
import type { ApiError, ApiResult } from '@admin-kit/core/client'
import type { PeopleApi } from '@admin-kit/people/client'
import {
  Badge,
  BannerView,
  Button,
  ButtonRow,
  Card,
  ConfirmDialog,
  Drawer,
  DrawerBody,
  EmptyState,
  FormField,
  FormStack,
  Input,
  PanelContent,
  SectionHeader,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TableSkeleton,
  Text,
  Textarea,
  Truncate,
  VisuallyHidden,
  useAdminKit,
  useToast,
  type BadgeTone,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { allows } from './helpers'

export type BannersSectionProps = {
  api: BannersApi
  config: BannersConfig
  /** The People client, when that add-on is installed: its saved segments can be targeted. */
  people?: PeopleApi
}

type Segment = { id: string; name: string; search: string }

/** The saved segments, or why they cannot be shown. Only `ready` says one is missing. */
type Segments =
  | { status: 'loading' | 'unavailable' }
  | { status: 'failed'; message: string; retry: () => void }
  | { status: 'ready'; items: Segment[] }

const STATUS_TONE: Record<Banner['status'], BadgeTone> = {
  draft: 'neutral',
  scheduled: 'accent',
  live: 'positive',
  ended: 'neutral',
  withdrawn: 'warning',
  archived: 'neutral',
}

/** A request that never reaches the server rejects instead of answering. */
async function settle<T>(request: Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  try {
    return await request
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { data: null, error: { status: 0, code: 'UNREACHABLE', message } }
  }
}

/** Every time in this section is UTC, so two admins read the same window. */
function formatUtc(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(new Date(value))
}

/** What the form edits: text inputs, turned into content when sent. */
type Form = {
  title: string
  body: string
  ctaLabel: string
  ctaHref: string
  tone: BannerContent['tone']
  priority: string
  paths: string
  audience: BannerContent['audience']
  segmentId: string
  /** `YYYY-MM-DDTHH:mm`, read as UTC. */
  startsAt: string
  endsAt: string
}

const toInput = (iso: string | null) => iso?.slice(0, 16) ?? ''

/** The input's UTC time, keeping the stored seconds of a value nobody touched. */
const fromInput = (value: string, stored: string | null) =>
  value === '' ? null : value === toInput(stored) ? stored : `${value}:00.000Z`

function toForm(content: BannerContent | undefined): Form {
  return {
    title: content?.title ?? '',
    body: content?.body ?? '',
    ctaLabel: content?.cta?.label ?? '',
    ctaHref: content?.cta?.href ?? '',
    tone: content?.tone ?? 'info',
    priority: String(content?.priority ?? 0),
    paths: content?.paths.join('\n') ?? '',
    audience: content?.audience ?? 'everyone',
    segmentId: content?.segmentId ?? '',
    startsAt: toInput(content?.startsAt ?? null),
    endsAt: toInput(content?.endsAt ?? null),
  }
}

function toContent(form: Form, stored: BannerContent | undefined): BannerContent {
  const label = form.ctaLabel.trim()
  const href = form.ctaHref
  return {
    title: form.title.trim(),
    body: form.body.trim(),
    // Half a link is sent as it is, so the server says what is missing.
    cta: label || href ? { label, href } : null,
    tone: form.tone,
    priority: Number(form.priority || 0),
    paths: form.paths
      .split('\n')
      .map((path) => path.trim())
      .filter(Boolean),
    audience: form.audience,
    segmentId: form.audience === 'segment' ? form.segmentId || null : null,
    startsAt: fromInput(form.startsAt, stored?.startsAt ?? null),
    endsAt: fromInput(form.endsAt, stored?.endsAt ?? null),
  }
}

/** What the table and the preview say about who a banner is for. */
function useAudienceText(segments: Segments) {
  const { t } = useAdminKit()
  return (audience: BannerContent['audience'], segmentId: string | null) => {
    if (audience === 'everyone') return t('banners.preview.everyone')
    if (audience === 'signed-in') return t('banners.preview.signedIn')
    if (audience === 'signed-out') return t('banners.preview.signedOut')
    if (!segmentId) return t('banners.segment.choose')
    if (segments.status !== 'ready') return t('banners.preview.someSegment')
    const segment = segments.items.find((item) => item.id === segmentId)
    return segment
      ? t('banners.preview.segment', { name: segment.name })
      : t('banners.segment.missing')
  }
}

/** Saved segments, loaded once. Without People there are none to load. */
function useSegments(people: PeopleApi | undefined): Segments {
  const [state, setState] = useState<Segments>({ status: 'loading' })
  const latest = useRef(0)

  const load = useCallback(async () => {
    if (!people) return
    const request = ++latest.current
    setState({ status: 'loading' })
    const result = await settle(people.segments())
    if (request !== latest.current) return
    setState(
      result.error
        ? { status: 'failed', message: result.error.message, retry: () => void load() }
        : { status: 'ready', items: result.data.segments },
    )
  }, [people])

  useEffect(() => {
    void load()
  }, [load])

  return people ? state : { status: 'unavailable' }
}

export function BannersSection({ api, config, people }: BannersSectionProps) {
  const { t, locale } = useAdminKit()
  const [rows, setRows] = useState<Banner[] | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  /** The banner in the drawer; `opening` remounts the form for each one. */
  const [editing, setEditing] = useState<{ opening: number; banner: Banner | null } | null>(null)
  const openings = useRef(0)
  const segments = useSegments(config.segmentsAvailable ? people : undefined)
  const audienceText = useAudienceText(segments)

  // Only the latest request may write state; a slow earlier one is dropped.
  const latest = useRef(0)
  const load = useCallback(async () => {
    const request = ++latest.current
    const result = await settle(api.list())
    if (request !== latest.current) return
    if (result.error) {
      setError(result.error)
      return
    }
    setError(null)
    setRows(result.data.banners)
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  const open = (banner: Banner | null) => setEditing({ opening: ++openings.current, banner })
  const canEdit = allows(config, 'banners.edit')
  const canPublish = allows(config, 'banners.publish')
  const newButton = canEdit ? (
    <Button iconLeft="plus" onClick={() => open(null)}>
      {t('banners.new')}
    </Button>
  ) : null

  function describeWindow(content: BannerContent) {
    return t('banners.preview.window', {
      start: content.startsAt ? formatUtc(content.startsAt, locale) : t('banners.preview.now'),
      end: content.endsAt ? formatUtc(content.endsAt, locale) : t('banners.preview.open'),
    })
  }

  return (
    <PanelContent>
      <SectionHeader title={t('banners.title')} meta={t('banners.meta')} actions={newButton} />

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
          <EmptyState
            icon="megaphone"
            title={t('banners.empty.title')}
            description={t('banners.empty.body')}
          />
        </Card>
      ) : (
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>{t('banners.col.banner')}</TableHeaderCell>
              <TableHeaderCell>{t('banners.col.status')}</TableHeaderCell>
              <TableHeaderCell>{t('banners.col.audience')}</TableHeaderCell>
              <TableHeaderCell>{t('banners.col.window')}</TableHeaderCell>
              <TableHeaderCell>{t('banners.col.priority')}</TableHeaderCell>
              <TableHeaderCell>
                <VisuallyHidden>{t('banners.col.actions')}</VisuallyHidden>
              </TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => {
              // A published banner is described by what people see, not by the draft.
              // A draft the server cannot read leaves the last publication, if any.
              const shown =
                row.state === 'published' && row.published
                  ? row.published
                  : (row.draft ?? row.published)
              const title = shown?.title ?? t('banners.untitled')
              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <Truncate maxWidth={260} title={title}>
                      {title}
                    </Truncate>
                  </TableCell>
                  <TableCell>
                    <Badge tone={STATUS_TONE[row.status]} dot>
                      {t(`banners.status.${row.status}`)}
                    </Badge>
                    {row.draft === null ? (
                      <>
                        {' '}
                        <Badge tone="danger">{t('banners.unreadable')}</Badge>
                      </>
                    ) : row.state === 'published' && row.hasUnpublishedChanges ? (
                      <>
                        {' '}
                        <Badge tone="warning">{t('banners.unpublished')}</Badge>
                      </>
                    ) : null}
                  </TableCell>
                  <TableCell muted>
                    {shown ? audienceText(shown.audience, shown.segmentId) : '—'}
                  </TableCell>
                  <TableCell muted>{shown ? describeWindow(shown) : '—'}</TableCell>
                  <TableCell mono>{shown?.priority ?? '—'}</TableCell>
                  <TableCell>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t(canEdit ? 'banners.editFor' : 'banners.viewFor', { title })}
                      onClick={() => open(row)}
                    >
                      {t(canEdit ? 'banners.edit' : 'banners.view')}
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}

      {editing ? (
        <BannerEditor
          key={editing.opening}
          api={api}
          config={config}
          banner={editing.banner}
          segments={segments}
          canEdit={canEdit}
          canPublish={canPublish}
          describeWindow={describeWindow}
          onChanged={() => void load()}
          onClose={() => setEditing(null)}
          onReload={open}
        />
      ) : null}
    </PanelContent>
  )
}

function BannerEditor({
  api,
  config,
  banner,
  segments,
  canEdit,
  canPublish,
  describeWindow,
  onChanged,
  onClose,
  onReload,
}: {
  api: BannersApi
  config: BannersConfig
  banner: Banner | null
  segments: Segments
  canEdit: boolean
  canPublish: boolean
  describeWindow: (content: BannerContent) => string
  onChanged: () => void
  onClose: () => void
  onReload: (banner: Banner | null) => void
}) {
  const { t } = useAdminKit()
  const toast = useToast()
  const audienceText = useAudienceText(segments)
  /** The banner as the server last answered: its version guards the next write. */
  const [record, setRecord] = useState(banner)
  const [form, setForm] = useState(() => toForm(banner?.draft ?? banner?.published ?? undefined))
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<ApiError | null>(null)
  const [archiving, setArchiving] = useState(false)
  const running = useRef(false)
  // A request that answers after the drawer closed must not act on it.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const stored = record?.draft ?? undefined
  const content = toContent(form, stored)
  const dirty =
    !stored || JSON.stringify(content) !== JSON.stringify(toContent(toForm(stored), stored))
  const complete = content.title !== '' && content.body !== ''
  const scheduled = content.startsAt !== null && Date.parse(content.startsAt) > Date.now()
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }))
    setFailure(null)
  }

  /** Runs one write at a time and shows why it failed. */
  async function run(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setFailure(null)
    try {
      await action()
    } finally {
      running.current = false
      if (alive.current) setBusy(false)
      onChanged()
    }
  }

  async function send(request: Promise<ApiResult<Banner>>): Promise<Banner | null> {
    const result = await settle(request)
    if (result.error) {
      if (alive.current) setFailure(result.error)
      return null
    }
    if (alive.current) setRecord(result.data)
    return result.data
  }

  const saveDraft = () => send(record ? api.update(record, content) : api.create(content))

  const save = () =>
    run(async () => {
      if (await saveDraft()) toast({ tone: 'success', title: t('banners.toast.saved') })
    })

  const publish = () =>
    run(async () => {
      // Publish what is on screen: save it first, when it differs from the draft.
      const saved = dirty && canEdit ? await saveDraft() : record
      if (!saved) return
      const published = await send(api.publish(saved))
      if (!published) return
      toast({
        tone: 'success',
        title: t(
          published.status === 'scheduled' ? 'banners.toast.scheduled' : 'banners.toast.published',
        ),
      })
      if (alive.current) onClose()
    })

  const withdraw = () =>
    run(async () => {
      if (record && (await send(api.withdraw(record)))) {
        toast({ tone: 'success', title: t('banners.toast.withdrawn') })
        if (alive.current) onClose()
      }
    })

  const archive = () =>
    run(async () => {
      if (record && (await send(api.archive(record)))) {
        toast({ tone: 'success', title: t('banners.toast.archived') })
        if (alive.current) onClose()
      }
    })

  /** Drops the form for the banner as it is on the server now. */
  async function reload() {
    const result = await settle(api.list())
    if (!alive.current) return
    if (result.error) {
      setFailure(result.error)
      return
    }
    const current = result.data.banners.find((item) => item.id === record?.id)
    if (current) onReload(current)
    else onClose()
  }

  const readOnly = !canEdit || busy
  const option = <V extends string>(value: V, label: string) => ({ value, label })
  const audiences = config.audiences.filter(
    (audience) =>
      audience !== 'segment' ||
      (config.segmentsAvailable && segments.status !== 'unavailable') ||
      form.audience === 'segment',
  )

  const segmentOptions =
    segments.status === 'ready'
      ? segments.items.filter((item) => !item.search).map((item) => option(item.id, item.name))
      : []
  if (form.segmentId && !segmentOptions.some((item) => item.value === form.segmentId)) {
    const saved =
      segments.status === 'ready' ? segments.items.find((item) => item.id === form.segmentId) : null
    const label =
      segments.status === 'ready'
        ? saved
          ? t('banners.segment.searchBased', { name: saved.name })
          : t('banners.segment.missing')
        : t('banners.preview.someSegment')
    segmentOptions.push(option(form.segmentId, label))
  }

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t(record ? 'banners.editorTitle.edit' : 'banners.new')}
      description={t('banners.drawer.description')}
    >
      <DrawerBody>
        {record && record.draft === null ? (
          <div role="alert">
            <Text>{t('banners.unreadableHint')}</Text>
          </div>
        ) : null}
        <FormStack>
          <FormField label={t('banners.field.title')}>
            <Input
              value={form.title}
              maxLength={120}
              disabled={readOnly}
              onChange={(event) => set('title', event.target.value)}
            />
          </FormField>
          <FormField
            label={t('banners.field.body')}
            hint={t('banners.field.bodyHint', { count: form.body.length })}
          >
            <Textarea
              value={form.body}
              maxLength={500}
              disabled={readOnly}
              onChange={(event) => set('body', event.target.value)}
            />
          </FormField>
          <FormField label={t('banners.field.ctaLabel')}>
            <Input
              value={form.ctaLabel}
              maxLength={60}
              disabled={readOnly}
              onChange={(event) => set('ctaLabel', event.target.value)}
            />
          </FormField>
          <FormField label={t('banners.field.ctaHref')} hint={t('banners.field.ctaHrefHint')}>
            <Input
              mono
              value={form.ctaHref}
              disabled={readOnly}
              onChange={(event) => set('ctaHref', event.target.value)}
            />
          </FormField>
          <FormField label={t('banners.field.tone')}>
            <Select
              aria-label={t('banners.field.tone')}
              value={form.tone}
              disabled={readOnly}
              options={config.tones.map((tone) => option(tone, t(`banners.tone.${tone}`)))}
              onValueChange={(tone) => set('tone', tone)}
            />
          </FormField>
          <FormField label={t('banners.field.audience')}>
            <Select
              aria-label={t('banners.field.audience')}
              value={form.audience}
              disabled={readOnly}
              options={audiences.map((audience) =>
                option(audience, t(`banners.audience.${audience}`)),
              )}
              onValueChange={(audience) => set('audience', audience)}
            />
          </FormField>
          {form.audience === 'segment' ? (
            <FormField
              label={t('banners.field.segment')}
              hint={t('banners.field.segmentHint')}
              error={segments.status === 'failed' ? t('banners.segment.failed') : undefined}
            >
              <Select
                aria-label={t('banners.field.segment')}
                value={form.segmentId}
                placeholder={t(
                  segments.status === 'loading' ? 'common.loading' : 'banners.segment.choose',
                )}
                disabled={readOnly || segments.status !== 'ready'}
                options={segmentOptions}
                onValueChange={(segmentId) => set('segmentId', segmentId)}
              />
              {segments.status === 'failed' ? (
                <ButtonRow>
                  <Button size="sm" variant="secondary" onClick={segments.retry}>
                    {t('common.retry')}
                  </Button>
                </ButtonRow>
              ) : null}
            </FormField>
          ) : null}
          <FormField label={t('banners.field.starts')} hint={t('banners.field.startsHint')}>
            <Input
              type="datetime-local"
              value={form.startsAt}
              disabled={readOnly}
              onChange={(event) => set('startsAt', event.target.value)}
            />
          </FormField>
          <FormField label={t('banners.field.ends')} hint={t('banners.field.endsHint')}>
            <Input
              type="datetime-local"
              value={form.endsAt}
              disabled={readOnly}
              onChange={(event) => set('endsAt', event.target.value)}
            />
          </FormField>
          <FormField label={t('banners.field.paths')} hint={t('banners.field.pathsHint')}>
            <Textarea
              mono
              rows={2}
              value={form.paths}
              disabled={readOnly}
              onChange={(event) => set('paths', event.target.value)}
            />
          </FormField>
          <FormField label={t('banners.field.priority')} hint={t('banners.field.priorityHint')}>
            <Input
              type="number"
              min={0}
              max={100}
              value={form.priority}
              disabled={readOnly}
              onChange={(event) => set('priority', event.target.value)}
            />
          </FormField>
        </FormStack>

        <section aria-label={t('banners.preview')}>
          <FormStack>
            <Text>{t('banners.preview')}</Text>
            <BannerView
              title={content.title || t('banners.preview.placeholderTitle')}
              body={content.body || t('banners.preview.placeholderBody')}
              cta={content.cta?.label ? content.cta : null}
              tone={content.tone}
            />
            <Text>{audienceText(content.audience, content.segmentId)}</Text>
            <Text>{describeWindow(content)}</Text>
            <Text>{t('banners.preview.timezone')}</Text>
          </FormStack>
        </section>

        {failure ? (
          <div role="alert">
            <Text>
              {failure.code === 'BANNER_CHANGED'
                ? t('banners.stale')
                : failure.message || t('banners.toast.failed')}
            </Text>
            {failure.code === 'BANNER_CHANGED' ? (
              <ButtonRow>
                <Button size="sm" variant="secondary" onClick={() => void reload()}>
                  {t('banners.reload')}
                </Button>
              </ButtonRow>
            ) : null}
          </div>
        ) : null}

        <ButtonRow>
          {canEdit ? (
            <Button variant="secondary" disabled={busy || !complete || !dirty} onClick={save}>
              {t('banners.save')}
            </Button>
          ) : null}
          {canPublish && (canEdit || record) ? (
            <Button disabled={busy || !complete} onClick={publish}>
              {t(scheduled ? 'banners.schedule' : 'banners.publish')}
            </Button>
          ) : null}
          {canPublish && record?.state === 'published' ? (
            <Button variant="secondary" disabled={busy} onClick={withdraw}>
              {t('banners.withdraw')}
            </Button>
          ) : null}
          {canPublish && record ? (
            <Button variant="ghost" disabled={busy} onClick={() => setArchiving(true)}>
              {t('banners.archive')}
            </Button>
          ) : null}
        </ButtonRow>
      </DrawerBody>

      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        tone="danger"
        title={t('banners.archive.title')}
        description={t('banners.archive.body')}
        confirmLabel={t('banners.archive')}
        cancelLabel={t('common.cancel')}
        onConfirm={async () => {
          await archive()
          if (alive.current) setArchiving(false)
        }}
      />
    </Drawer>
  )
}
