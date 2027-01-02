import type { ListedNote, PeopleApi } from '@admin-kit/people/client'
import {
  Button,
  ButtonRow,
  ConfirmDialog,
  EmptyState,
  FormField,
  ListRow,
  Stack,
  TablePagination,
  TableSkeleton,
  Text,
  Textarea,
  useAdminKit,
  useToast,
} from '@admin-kit/ui'
import { useEffect, useState } from 'react'
import { formatInstant } from './format'

const PAGE = 20
const MAX_NOTE_LENGTH = 4000

type Loaded = { notes: ListedNote[]; total: number }
/** `stale`: someone changed the note, and the list holding its new text is on the way. */
type Editing = { id: string; body: string; version: number; stale: boolean; conflict: boolean }

/** A dropped connection rejects instead of answering with an error. */
const settle = <T,>(call: Promise<T>) => call.catch(() => null)

/**
 * The internal notes on one person. Mount it with the person's id as its `key`,
 * so a draft or a late answer never lands on another account.
 */
export function PersonNotes({
  api,
  userId,
  canWrite,
}: {
  api: PeopleApi
  userId: string
  canWrite: boolean
}) {
  const { t, locale } = useAdminKit()
  const toast = useToast()
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [addError, setAddError] = useState<string | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [editError, setEditError] = useState<string | undefined>(undefined)
  const [deleting, setDeleting] = useState<ListedNote | null>(null)

  const requestFailed = t('common.requestFailed')
  const reload = () => setAttempt((value) => value + 1)

  useEffect(() => {
    // Only the latest request may write: an earlier page must not replace a later one.
    let current = true
    setFailed(null)
    void settle(api.notes(userId, { limit: PAGE, offset })).then((result) => {
      if (!current) return
      if (!result || result.error) {
        setLoaded(null)
        setFailed(result?.error?.message || requestFailed)
        return
      }
      const { notes, total } = result.data
      // The last note of the last page was deleted: show the page before.
      if (offset > 0 && offset >= total) {
        setOffset(Math.max(0, Math.floor((total - 1) / PAGE) * PAGE))
        return
      }
      setLoaded(result.data)
      setEditing((edit) => {
        if (!edit?.stale) return edit
        const fresh = notes.find((note) => note.id === edit.id)
        // Not here: the draft stays, shown apart from the list.
        return fresh ? { ...edit, version: fresh.version, stale: false } : edit
      })
    })
    return () => {
      current = false
    }
  }, [api, userId, offset, attempt, requestFailed])

  async function add() {
    const body = draft.trim()
    if (!body) return setAddError(t('people.notes.required'))
    setAdding(true)
    setAddError(undefined)
    const result = await settle(api.createNote(userId, body))
    setAdding(false)
    // The draft stays, to be sent again.
    if (!result || result.error) return setAddError(result?.error?.message || requestFailed)
    setDraft('')
    toast({ tone: 'success', title: t('people.notes.added') })
    // The newest note is on the first page.
    setOffset(0)
    reload()
  }

  async function save(edit: Editing) {
    const body = edit.body.trim()
    if (!body) return setEditError(t('people.notes.required'))
    setSaving(true)
    setEditError(undefined)
    const result = await settle(
      api.updateNote({ userId, id: edit.id, version: edit.version, body }),
    )
    setSaving(false)
    if (result?.error?.code === 'NOTE_CONFLICT') {
      setEditError(t('people.notes.conflict'))
      setEditing((current) => current && { ...current, stale: true, conflict: true })
      return reload()
    }
    if (!result || result.error) return setEditError(result?.error?.message || requestFailed)
    setEditing(null)
    toast({ tone: 'success', title: t('people.notes.updated') })
    reload()
  }

  /** Throws so the dialog stays open and shows why. */
  async function remove(note: ListedNote) {
    const result = await settle(api.deleteNote({ userId, id: note.id, version: note.version }))
    if (result?.error?.code === 'NOTE_CONFLICT') {
      reload()
      throw new Error(t('people.notes.deleteConflict'))
    }
    if (!result || result.error) throw new Error(result?.error?.message || requestFailed)
    toast(
      result.data.deleted
        ? { tone: 'success', title: t('people.notes.deleted') }
        : { tone: 'info', title: t('people.notes.alreadyDeleted') },
    )
    if (editing?.id === note.id) setEditing(null)
    reload()
  }

  const authorOf = (note: ListedNote) => {
    const name = note.author?.name || note.author?.email
    return name ? t('people.activity.actor', { name }) : t('people.notes.authorUnavailable')
  }

  // The note being edited is not on the page shown: deleted, or moved to another one.
  const orphan =
    editing && loaded && !loaded.notes.some((note) => note.id === editing.id) ? editing : null

  const noteRow = (note: ListedNote) => {
    const edit = editing?.id === note.id ? editing : null
    return (
      <ListRow key={note.id}>
        <Stack gap="sm">
          {/* After a conflict the current text shows above what was typed. */}
          {!edit || edit.conflict ? <Text preserveLines>{note.body}</Text> : null}
          <Text muted small>
            {`${authorOf(note)} · `}
            <time dateTime={new Date(note.createdAt).toISOString()}>
              {formatInstant(note.createdAt, locale)}
            </time>
            {note.version > 1
              ? ` · ${t('people.notes.edited', { time: formatInstant(note.updatedAt, locale) })}`
              : null}
          </Text>
          {edit ? (
            <>
              <FormField label={t('people.notes.editLabel')} error={editError}>
                <Textarea
                  rows={4}
                  maxLength={MAX_NOTE_LENGTH}
                  value={edit.body}
                  onChange={(event) => setEditing({ ...edit, body: event.target.value })}
                />
              </FormField>
              <ButtonRow>
                <Button
                  size="sm"
                  variant="primary"
                  loading={saving}
                  disabled={edit.stale}
                  onClick={() => void save(edit)}
                >
                  {t('people.notes.save')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => setEditing(null)}
                >
                  {t('common.cancel')}
                </Button>
              </ButtonRow>
            </>
          ) : note.canEdit || note.canDelete ? (
            <ButtonRow>
              {note.canEdit ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={saving || orphan !== null}
                  onClick={() => {
                    setEditError(undefined)
                    const { id, body, version } = note
                    setEditing({ id, body, version, stale: false, conflict: false })
                  }}
                >
                  {t('people.notes.edit')}
                </Button>
              ) : null}
              {note.canDelete ? (
                <Button size="sm" variant="ghost" onClick={() => setDeleting(note)}>
                  {t('people.notes.delete')}
                </Button>
              ) : null}
            </ButtonRow>
          ) : null}
        </Stack>
      </ListRow>
    )
  }

  return (
    <Stack gap="lg">
      {canWrite ? (
        <Stack gap="sm">
          <FormField
            label={t('people.notes.label')}
            hint={t('people.notes.visibility')}
            error={addError}
          >
            <Textarea
              rows={3}
              maxLength={MAX_NOTE_LENGTH}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </FormField>
          <ButtonRow>
            <Button variant="primary" loading={adding} onClick={() => void add()}>
              {t('people.notes.add')}
            </Button>
          </ButtonRow>
        </Stack>
      ) : (
        <Text muted small>
          {t('people.notes.visibility')}
        </Text>
      )}
      {orphan ? (
        <Stack gap="sm">
          <div role="alert">
            <Text>{t('people.notes.gone')}</Text>
          </div>
          <FormField label={t('people.notes.editLabel')}>
            <Textarea rows={4} readOnly value={orphan.body} />
          </FormField>
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
              {t('people.notes.discard')}
            </Button>
          </ButtonRow>
        </Stack>
      ) : null}
      {failed ? (
        <div role="alert">
          <EmptyState
            icon="cloud-off"
            title={t('people.notes.loadError')}
            description={failed}
            action={<Button onClick={reload}>{t('common.retry')}</Button>}
          />
        </div>
      ) : !loaded ? (
        <TableSkeleton label={t('common.loading')} />
      ) : loaded.notes.length === 0 ? (
        <EmptyState icon="notebook-pen" title={t('people.notes.empty')} />
      ) : (
        <div role="list" aria-label={t('people.tabs.notes')}>
          {loaded.notes.map(noteRow)}
        </div>
      )}
      {loaded && loaded.total > PAGE ? (
        <ButtonRow>
          <TablePagination
            page={{ offset, limit: PAGE, total: loaded.total }}
            onPageChange={(next) => {
              // Text whose note is gone stays until it is discarded.
              if (!orphan) setEditing(null)
              setOffset(next)
            }}
          />
        </ButtonRow>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('people.notes.deleteTitle')}
        description={t('people.notes.deleteBody')}
        confirmLabel={t('people.notes.delete')}
        cancelLabel={t('common.cancel')}
        tone="danger"
        onConfirm={() => (deleting ? remove(deleting) : undefined)}
      />
    </Stack>
  )
}
