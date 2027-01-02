// Tags, saved segments and bulk early access on the People page. Everything here
// is shown only by a server with `tags: true`.

import type { ApiResult } from '@admin-kit/core/client'
import type {
  BulkGrantResult,
  EarlyAccessApi,
  EarlyAccessConfig,
} from '@admin-kit/early-access/client'
import type { PeopleApi, Segment, Tag } from '@admin-kit/people/client'
import {
  ActionBanner,
  Button,
  Checkbox,
  Cluster,
  ConfirmDialog,
  Dialog,
  Drawer,
  DrawerBody,
  EmptyState,
  EntityList,
  EntityRow,
  FormField,
  Input,
  Select,
  Stack,
  TableSkeleton,
  Text,
  useAdminKit,
  useToast,
} from '@admin-kit/ui'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { inBatches, mergeResults } from './helpers'

/** The most tags one filter or one assignment takes, as the server says. */
export const MAX_FILTER_TAGS = 10

/** What the People page needs from Early Access, when that add-on is installed. */
export type PeopleEarlyAccess = {
  api: EarlyAccessApi
  config: EarlyAccessConfig
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** The data of a call, or a throw with what the server said. */
async function unwrap<T>(call: Promise<ApiResult<T>>): Promise<T> {
  const result = await call
  if (result.error) throw new Error(result.error.message)
  return result.data
}

export function useAudiences(api: PeopleApi, enabled: boolean) {
  const { t } = useAdminKit()
  const [tags, setTags] = useState<Tag[]>([])
  const [segments, setSegments] = useState<Segment[]>([])
  const [error, setError] = useState<string | null>(null)
  // Until one load succeeds, a missing tag says nothing about whether it was deleted.
  const [loaded, setLoaded] = useState(false)
  const requestId = useRef(0)
  const fallback = t('common.requestFailed')

  const reload = useCallback(async () => {
    if (!enabled) return
    const id = ++requestId.current
    try {
      const [found, saved] = await Promise.all([unwrap(api.tags()), unwrap(api.segments())])
      if (id !== requestId.current) return
      setTags(found.tags)
      setSegments(saved.segments)
      setLoaded(true)
      setError(null)
    } catch (failure) {
      if (id === requestId.current) setError(messageOf(failure, fallback))
    }
  }, [api, enabled, fallback])

  useEffect(() => {
    void reload()
  }, [reload])

  return { tags, segments, loaded, error, reload }
}

/** A name field in a dialog, which stays open and says why when saving fails. */
export function NameDialog({
  title,
  description,
  label,
  initial = '',
  onSave,
  onClose,
}: {
  title: string
  description?: string
  label: string
  initial?: string
  onSave: (name: string) => Promise<unknown>
  onClose: () => void
}) {
  const { t } = useAdminKit()
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError(undefined)
    try {
      await onSave(name.trim())
      onClose()
    } catch (failure) {
      setError(messageOf(failure, t('common.requestFailed')))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && !busy && onClose()}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!name.trim()}
            onClick={() => void submit()}
          >
            {t('people.save')}
          </Button>
        </>
      }
    >
      <form onSubmit={(event) => void submit(event)}>
        <FormField label={label} error={error}>
          <Input
            value={name}
            maxLength={50}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
      </form>
    </Dialog>
  )
}

/** Adds or removes tags on the selected people. */
export function TagDialog({
  api,
  mode,
  userIds,
  tags,
  maxBatchSize,
  onClose,
  onDone,
}: {
  api: PeopleApi
  mode: 'add' | 'remove'
  userIds: string[]
  tags: Tag[]
  maxBatchSize: number
  onClose: () => void
  /** Some or all of the change to these tags is stored. */
  onDone: (tagIds: string[]) => void
}) {
  const { t } = useAdminKit()
  const toast = useToast()
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Fixed when the dialog opens: the page may drop the selection while a retry is due.
  const [people] = useState(userIds)
  const count = people.length

  async function submit() {
    if (chosen.length === 0) return setError(t('people.tags.choose'))
    setBusy(true)
    setError(null)
    let missing = 0
    try {
      const batch = Number.isInteger(maxBatchSize) && maxBatchSize > 0 ? maxBatchSize : 100
      // Assigning twice changes nothing, so a retry after a failed batch is safe.
      for (let from = 0; from < count; from += batch) {
        const ids = people.slice(from, from + batch)
        if (mode === 'add') missing += (await unwrap(api.assignTags(chosen, ids))).notFound.length
        else await unwrap(api.unassignTags(chosen, ids))
      }
    } catch (failure) {
      setBusy(false)
      setError(messageOf(failure, t('common.requestFailed')))
      onDone(chosen)
      return
    }
    toast({
      tone: 'success',
      title: t(mode === 'add' ? 'people.tags.added' : 'people.tags.removed'),
    })
    if (missing > 0) {
      toast({ tone: 'warning', title: t('people.tags.notFound', { count: missing }) })
    }
    onDone(chosen)
    onClose()
  }

  const title = t(mode === 'add' ? 'people.tags.add' : 'people.tags.remove')
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && !busy && onClose()}
      title={title}
      description={t(
        mode === 'add'
          ? count === 1
            ? 'people.tags.addDescriptionOne'
            : 'people.tags.addDescription'
          : count === 1
            ? 'people.tags.removeDescriptionOne'
            : 'people.tags.removeDescription',
        { count },
      )}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={tags.length === 0}
            onClick={() => void submit()}
          >
            {title}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        {tags.length === 0 ? <Text muted>{t('people.tags.emptyHint')}</Text> : null}
        {tags.map((tag) => (
          <Checkbox
            key={tag.id}
            label={tag.name}
            checked={chosen.includes(tag.id)}
            disabled={busy || (!chosen.includes(tag.id) && chosen.length >= MAX_FILTER_TAGS)}
            onCheckedChange={(checked) =>
              setChosen((current) =>
                checked ? [...current, tag.id] : current.filter((id) => id !== tag.id),
              )
            }
          />
        ))}
        {error ? (
          <div role="alert">
            <Text>{error}</Text>
          </div>
        ) : null}
      </Stack>
    </Dialog>
  )
}

type Managed = { kind: 'tag'; tag: Tag } | { kind: 'segment'; segment: Segment }

/** Creates, renames and deletes tags; renames and deletes saved segments. */
export function ManageAudiencesDrawer({
  api,
  open,
  tags,
  segments,
  error,
  reload,
  onClose,
  onChanged,
}: {
  api: PeopleApi
  open: boolean
  tags: Tag[]
  segments: Segment[]
  error: string | null
  reload: () => Promise<void>
  onClose: () => void
  /** A deleted tag changes who the list shows. */
  onChanged: (deletedTagId?: string) => void
}) {
  const { t } = useAdminKit()
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<Managed | null>(null)
  const [deleting, setDeleting] = useState<Managed | null>(null)

  const nameOf = (item: Managed) => (item.kind === 'tag' ? item.tag.name : item.segment.name)

  const changed = async (deletedTagId?: string) => {
    await reload()
    onChanged(deletedTagId)
  }

  const rename = async (item: Managed, name: string) => {
    if (item.kind === 'tag') await unwrap(api.renameTag(item.tag.id, name))
    else {
      const { id, status, search, tagIds } = item.segment
      await unwrap(api.updateSegment(id, { name, status, search, tagIds }))
    }
    await changed()
  }

  const rowActions = (item: Managed) => (
    <>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('people.renameFor', { name: nameOf(item) })}
        onClick={() => setRenaming(item)}
      >
        {t('people.rename')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={t('people.deleteFor', { name: nameOf(item) })}
        onClick={() => setDeleting(item)}
      >
        {t('people.delete')}
      </Button>
    </>
  )

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t('people.tags.manage')}
      description={t('people.tags.manageDescription')}
    >
      <DrawerBody>
        {error ? (
          <EmptyState
            icon="cloud-off"
            title={t('people.tags.loadError')}
            description={error}
            action={<Button onClick={() => void reload()}>{t('common.retry')}</Button>}
          />
        ) : (
          <Stack gap="lg">
            <Cluster gap="sm" justify="between">
              <Text>{t('people.tags.title')}</Text>
              <Button size="sm" iconLeft="plus" onClick={() => setCreating(true)}>
                {t('people.tags.create')}
              </Button>
            </Cluster>
            <EntityList
              aria-label={t('people.tags.title')}
              empty={<EmptyState compact icon="inbox" title={t('people.tags.empty')} />}
            >
              {tags.map((tag) => (
                <EntityRow
                  key={tag.id}
                  title={tag.name}
                  actions={rowActions({ kind: 'tag', tag })}
                />
              ))}
            </EntityList>
            <Text>{t('people.segments.title')}</Text>
            <EntityList
              aria-label={t('people.segments.title')}
              empty={<EmptyState compact icon="inbox" title={t('people.segments.empty')} />}
            >
              {segments.map((segment) => (
                <EntityRow
                  key={segment.id}
                  title={segment.name}
                  actions={rowActions({ kind: 'segment', segment })}
                />
              ))}
            </EntityList>
          </Stack>
        )}
      </DrawerBody>
      {creating ? (
        <NameDialog
          title={t('people.tags.create')}
          label={t('people.tags.new')}
          onSave={async (name) => {
            await unwrap(api.createTag(name))
            await reload()
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {renaming ? (
        <NameDialog
          title={t('people.renameFor', { name: nameOf(renaming) })}
          label={t(renaming.kind === 'tag' ? 'people.tags.new' : 'people.segment.name')}
          initial={nameOf(renaming)}
          onSave={(name) => rename(renaming, name)}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={
          deleting
            ? t(
                deleting.kind === 'tag' ? 'people.tags.deleteTitle' : 'people.segment.deleteTitle',
                { name: nameOf(deleting) },
              )
            : ''
        }
        description={
          deleting
            ? t(deleting.kind === 'tag' ? 'people.tags.deleteBody' : 'people.segment.deleteBody')
            : undefined
        }
        confirmLabel={t('people.delete')}
        cancelLabel={t('common.cancel')}
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return
          if (deleting.kind === 'tag') await unwrap(api.deleteTag(deleting.tag.id))
          else await unwrap(api.deleteSegment(deleting.segment.id))
          await changed(deleting.kind === 'tag' ? deleting.tag.id : undefined)
        }}
      />
    </Drawer>
  )
}

/** The people a grant is about, fixed when the dialog opens. */
export type GrantTargets = { userIds: string[]; names: ReadonlyMap<string, string> }

type Outcomes = BulkGrantResult['results']

/**
 * Grants one feature through Early Access's own bulk route, so its permission,
 * required fields and hooks all apply. It shows the people it skipped and the
 * ones that failed.
 */
export function GrantDialog({
  earlyAccess,
  load,
  onClose,
}: {
  earlyAccess: PeopleEarlyAccess
  /** Reads who the grant is for. Called once, and again only on Retry. */
  load: () => Promise<GrantTargets>
  onClose: () => void
}) {
  const { t } = useAdminKit()
  const { api, config } = earlyAccess
  const [targets, setTargets] = useState<GrantTargets | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [feature, setFeature] = useState(config.features[0] ?? '')
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [outcomes, setOutcomes] = useState<Outcomes>([])
  const [error, setError] = useState<string | null>(null)
  const [started, setStarted] = useState(false)
  const attempt = useRef(0)
  const reader = useRef(load)
  const required = config.fields.filter((field) => field.required)
  const fallback = t('common.requestFailed')

  const readTargets = useCallback(async () => {
    const id = ++attempt.current
    setLoadError(null)
    try {
      const found = await reader.current()
      if (id === attempt.current) setTargets(found)
    } catch (failure) {
      if (id === attempt.current) setLoadError(messageOf(failure, fallback))
    }
  }, [fallback])

  useEffect(() => {
    void readTargets()
    return () => {
      attempt.current++
    }
  }, [readTargets])

  const count = targets?.userIds.length ?? 0
  const done = new Set(outcomes.map((outcome) => outcome.userId))
  const remaining = targets?.userIds.filter((id) => !done.has(id)) ?? []
  const finished = started && !busy && error === null

  async function submit() {
    if (!targets || busy) return
    const missing = required.find(
      (field) => field.type !== 'boolean' && !values[field.name]?.trim(),
    )
    if (missing) return setError(t('people.grant.required', { field: missing.label }))
    const extra: Record<string, unknown> = {}
    for (const field of required) {
      const value = values[field.name] ?? ''
      extra[field.name] =
        field.type === 'number'
          ? Number(value)
          : field.type === 'boolean'
            ? value === 'true'
            : value
    }
    setBusy(true)
    setError(null)
    const batched = await inBatches<BulkGrantResult>(
      remaining,
      config.maxBatchSize,
      async (userIds) => {
        try {
          return await api.bulkGrant({ ...extra, feature, userIds })
        } catch (failure) {
          // A dropped connection keeps what the earlier batches reported.
          return {
            data: null,
            error: { status: 0, code: 'NETWORK', message: messageOf(failure, fallback) },
          }
        }
      },
      mergeResults,
    )
    setBusy(false)
    const results = batched.data?.results ?? []
    if (results.length > 0) {
      setStarted(true)
      setOutcomes((current) => [...current, ...results])
    }
    if (batched.error) return setError(batched.error.message)
    setStarted(true)
  }

  const nameOf = (id: string) => targets?.names.get(id) ?? id
  const granted = outcomes.filter((outcome) => outcome.status === 'granted').length
  const skipped = outcomes.filter((outcome) => outcome.status === 'skipped')
  const failed = outcomes.filter((outcome) => outcome.status === 'failed')
  const notable = outcomes.filter((outcome) => outcome.status !== 'granted' || outcome.hookError)

  const question = t(count === 1 ? 'people.grant.confirmOne' : 'people.grant.confirm', {
    feature,
    count,
  })

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && !busy && onClose()}
      title={t('people.grant')}
      footer={
        finished ? (
          <Button variant="primary" onClick={onClose}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              {t(started ? 'common.close' : 'common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!targets || count === 0}
              onClick={() => void submit()}
            >
              {t(started ? 'common.retry' : 'people.grant')}
            </Button>
          </>
        )
      }
    >
      <Stack gap="md">
        {loadError ? (
          <div role="alert">
            <ActionBanner
              title={loadError}
              actions={
                <Button size="sm" onClick={() => void readTargets()}>
                  {t('common.retry')}
                </Button>
              }
            />
          </div>
        ) : targets === null ? (
          <TableSkeleton label={t('people.grant.preparing')} />
        ) : count === 0 ? (
          <Text>{t('people.grant.nobody')}</Text>
        ) : !started ? (
          <>
            <FormField label={t('people.grant.feature')}>
              <Select
                aria-label={t('people.grant.feature')}
                value={feature}
                disabled={busy}
                options={config.features.map((value) => ({ value, label: value }))}
                onValueChange={setFeature}
              />
            </FormField>
            {required.map((field) => (
              <FormField key={field.name} label={field.label}>
                {field.type === 'enum' || field.type === 'boolean' ? (
                  <Select
                    aria-label={field.label}
                    value={values[field.name] ?? (field.type === 'boolean' ? 'false' : '')}
                    disabled={busy}
                    options={
                      field.type === 'boolean'
                        ? [
                            { value: 'true', label: t('common.yes') },
                            { value: 'false', label: t('common.no') },
                          ]
                        : (field.options ?? []).map((value) => ({ value, label: value }))
                    }
                    onValueChange={(value) =>
                      setValues((current) => ({ ...current, [field.name]: value }))
                    }
                  />
                ) : (
                  <Input
                    type={
                      field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'
                    }
                    value={values[field.name] ?? ''}
                    disabled={busy}
                    onChange={(event) => {
                      const value = event.target.value
                      setValues((current) => ({ ...current, [field.name]: value }))
                    }}
                  />
                )}
              </FormField>
            ))}
            <Text>{question}</Text>
            <Text muted small>
              {t('people.grant.snapshot')}
            </Text>
          </>
        ) : (
          <>
            <div role="status">
              <Text>
                {t('people.grant.summary', {
                  granted,
                  skipped: skipped.length,
                  failed: failed.length,
                })}
              </Text>
            </div>
            {notable.length > 0 ? (
              <EntityList aria-label={t('people.grant.outcomes')}>
                {notable.map((outcome) => (
                  <EntityRow
                    key={outcome.userId}
                    title={nameOf(outcome.userId)}
                    subtitle={
                      outcome.status === 'skipped'
                        ? t('people.grant.skipped')
                        : outcome.status === 'failed'
                          ? t('people.grant.failed', { error: outcome.error ?? fallback })
                          : t('people.grant.hookFailed')
                    }
                  />
                ))}
              </EntityList>
            ) : null}
          </>
        )}
        {error ? (
          <div role="alert">
            <Text>
              {remaining.length > 0 && started
                ? t('people.grant.interrupted', { count: remaining.length, error })
                : error}
            </Text>
          </div>
        ) : null}
      </Stack>
    </Dialog>
  )
}
