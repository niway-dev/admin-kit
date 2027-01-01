import type { FeaturesApi, FoundPerson, ListedGrant } from '@admin-kit/features/client'
import { Badge, Button, Cluster, Input, Stack, Text, useAdminKit } from '@admin-kit/ui'
import { useEffect, useState } from 'react'

/** The backend refuses a shorter search. */
const MIN_QUERY = 2
const DEBOUNCE_MS = 250

export type PeoplePickerProps = {
  api: FeaturesApi
  /** Who already has a grant or an opt-in, so the list says so. */
  current: readonly ListedGrant[]
  onPick: (person: FoundPerson) => Promise<void>
}

type Found = { query: string; people: FoundPerson[]; error: string | null }

/**
 * Finds people by part of their email or name and grants to the one picked. The
 * results stay after a pick, so an admin can add several people in a row.
 */
export function PeoplePicker({ api, current, onPick }: PeoplePickerProps) {
  const { t } = useAdminKit()
  const [text, setText] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [picking, setPicking] = useState<string | null>(null)

  const query = text.trim()
  const searching = query.length >= MIN_QUERY

  useEffect(() => {
    if (!searching) {
      setFound(null)
      return
    }
    // A search that was replaced by a newer one may not write its result.
    let stale = false
    const timer = setTimeout(async () => {
      let next: Found
      try {
        const { data, error } = await api.people(query)
        next = { query, people: data?.people ?? [], error: error?.message ?? null }
      } catch {
        // The client throws when the network fails.
        next = { query, people: [], error: t('features.toast.failed') }
      }
      if (!stale) setFound(next)
    }, DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [api, query, searching, t])

  async function pick(person: FoundPerson) {
    setPicking(person.id)
    try {
      await onPick(person)
    } finally {
      setPicking(null)
    }
  }

  // While a newer search runs, the people of the previous one are not offered.
  const shown = searching && found?.query === query ? found : null
  const status = !searching
    ? null
    : shown === null
      ? t('common.loading')
      : shown.error !== null
        ? shown.error
        : shown.people.length === 0
          ? t('features.search.empty')
          : null

  return (
    <Stack gap="sm">
      <Input
        type="search"
        autoComplete="off"
        iconLeft="search"
        label={t('features.search.addPersonLabel')}
        hint={!searching ? t('features.search.hint') : undefined}
        placeholder={t('features.search.label')}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div role="status">
        {status ? (
          <Text small muted>
            {status}
          </Text>
        ) : null}
      </div>
      {shown && shown.people.length > 0 ? (
        <Stack gap="sm" role="list" aria-label={t('features.search.results')}>
          {shown.people.map((person) => {
            const source = current.find((grant) => grant.userId === person.id)?.source
            return (
              <Cluster key={person.id} role="listitem" justify="between">
                <Stack gap="xs">
                  <Text>{person.name || person.email}</Text>
                  {person.name ? (
                    <Text small muted>
                      {person.email}
                    </Text>
                  ) : null}
                </Stack>
                {source === 'granted' ? (
                  <Badge tone="accent">{t('features.search.added')}</Badge>
                ) : (
                  <Button
                    size="sm"
                    aria-label={t('features.search.addPerson', { email: person.email })}
                    disabled={picking !== null}
                    onClick={() => void pick(person)}
                  >
                    {t('features.search.add')}
                  </Button>
                )}
              </Cluster>
            )
          })}
        </Stack>
      ) : null}
    </Stack>
  )
}
