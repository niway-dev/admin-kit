import type { ListedActivityEvent, ListedProfile, PeopleApi } from '@admin-kit/people/client'
import {
  ActionBanner,
  Button,
  EmptyState,
  ListRow,
  Stack,
  TableSkeleton,
  Text,
  useAdminKit,
  type MessageKey,
} from '@admin-kit/ui'
import { useEffect, useState } from 'react'
import { formatInstant } from './format'

const SOURCES: Record<string, MessageKey> = {
  waitlist: 'people.activity.source.waitlist',
  'early-access': 'people.activity.source.early-access',
  features: 'people.activity.source.features',
  host: 'people.activity.source.host',
}

/** The kit's own events, by source and name. A host's event shows as it wrote it. */
const EVENTS: Record<string, MessageKey> = {
  'waitlist.joined': 'people.activity.event.waitlist.joined',
  'waitlist.approved': 'people.activity.event.waitlist.approved',
  'waitlist.rejected': 'people.activity.event.waitlist.rejected',
  'early-access.added': 'people.activity.event.early-access.added',
  'early-access.approved': 'people.activity.event.early-access.approved',
  'early-access.rejected': 'people.activity.event.early-access.rejected',
  'early-access.revoked': 'people.activity.event.early-access.revoked',
  'features.granted': 'people.activity.event.features.granted',
  'features.opted-in': 'people.activity.event.features.opted-in',
}

/**
 * What happened to one person. Mount it with the person's id as its `key`, so
 * one person's history is never on screen under another's name.
 */
export function PersonActivity({ api, userId }: { api: PeopleApi; userId: string }) {
  const { t, locale } = useAdminKit()
  const [loaded, setLoaded] = useState<{ profile: ListedProfile | null } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    setLoaded(null)
    const show = (profile: ListedProfile | null) => {
      if (current) setLoaded({ profile })
    }
    void api.profile(userId).then(
      (result) => show(result.data ?? null),
      () => show(null),
    )
    return () => {
      current = false
    }
  }, [api, userId, attempt])

  const retry = (
    <Button onClick={() => setAttempt((value) => value + 1)}>{t('common.retry')}</Button>
  )

  if (!loaded) return <TableSkeleton label={t('common.loading')} />
  if (!loaded.profile) {
    return <EmptyState icon="cloud-off" title={t('people.activity.error')} action={retry} />
  }

  const { events, truncated, unavailable, restricted } = loaded.profile.activity
  const sourceLabel = (source: string) => {
    const key = SOURCES[source]
    return key ? t(key) : source
  }
  const eventLabel = (entry: ListedActivityEvent) => {
    const key = EVENTS[`${entry.source}.${entry.event}`]
    return key ? t(key, { subject: entry.subject ?? '' }) : entry.event
  }
  const actorLabel = ({ actor }: ListedActivityEvent) =>
    actor
      ? t('people.activity.actor', { name: actor.name || actor.email || actor.id })
      : t('people.activity.actorUnknown')

  return (
    <Stack gap="md">
      {unavailable.length > 0 ? (
        <ActionBanner
          title={t('people.activity.partial.title')}
          description={t('people.activity.partial.body', {
            sources: unavailable.map(sourceLabel).join(', '),
          })}
          actions={retry}
        />
      ) : null}
      {restricted ? (
        <Text muted small>
          {t('people.activity.restricted')}
        </Text>
      ) : null}
      {events.length > 0 ? (
        <div role="list" aria-label={t('people.tabs.activity')}>
          {events.map((entry) => (
            <ListRow key={JSON.stringify([entry.source, entry.id])}>
              <Text>{eventLabel(entry)}</Text>
              <Text muted small>
                {`${sourceLabel(entry.source)} · ${actorLabel(entry)}`}
              </Text>
              <Text muted small>
                <time dateTime={new Date(entry.occurredAt).toISOString()}>
                  {formatInstant(entry.occurredAt, locale)}
                </time>
              </Text>
            </ListRow>
          ))}
        </div>
      ) : unavailable.length === 0 && !restricted ? (
        <EmptyState icon="mail" title={t('people.activity.empty')} />
      ) : null}
      {truncated ? (
        <Text muted small>
          {t('people.activity.truncated', { count: events.length })}
        </Text>
      ) : null}
    </Stack>
  )
}
