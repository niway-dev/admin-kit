import { AdminKitProvider, refreshFeatures } from '@niway/admin-kit/react'
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'
import { useFeature } from '../lib/features'

export const Route = createFileRoute('/labs')({ component: Labs })

type LabsEntry = { key: string; available: boolean; optedIn: boolean; granted: boolean }

// The copy belongs to the client: the registry only says which keys are Labs.
const COPY: Record<string, { title: string; description: string }> = {
  'new-editor': {
    title: 'New editor',
    description: 'A rewritten editor we are still testing. Turn it on to try it.',
  },
}

function Labs() {
  const { data: session, isPending } = authClient.useSession()

  if (isPending) return <p>Loading…</p>
  if (!session) return <p>Sign in to see Labs.</p>

  return (
    <section>
      <h1>Labs</h1>
      <AdminKitProvider client={adminClient} locale="en">
        <Experiments userId={session.user.id} />
      </AdminKitProvider>
    </section>
  )
}

function Experiments({ userId }: { userId: string }) {
  // The effective value for this person: opt-in, grant, mode and default combined.
  const editorOn = useFeature('new-editor', { refreshKey: userId })
  const [labs, setLabs] = useState<LabsEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const result = await adminClient.features!.labs()
    if (result.error) setError(result.error.message)
    else setLabs(result.data.labs)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle(key: string, enabled: boolean) {
    setError(null)
    const result = await adminClient.features!.optIn(key, enabled)
    if (result.error) setError(result.error.message)
    // The cached flag map is stale now: read it again.
    await Promise.all([load(), refreshFeatures(adminClient)])
  }

  if (labs === null) return <p>{error ?? 'Loading…'}</p>
  return (
    <div>
      {error ? <p role="alert">{error}</p> : null}
      {labs.length === 0 ? <p>No experiments yet.</p> : null}
      <ul>
        {labs.map((entry) => (
          <li key={entry.key}>
            <label>
              <input
                type="checkbox"
                data-testid={`optin-${entry.key}`}
                checked={entry.optedIn || entry.granted}
                disabled={!entry.available || entry.granted}
                onChange={(event) => void toggle(entry.key, event.target.checked)}
              />{' '}
              <strong>{COPY[entry.key]?.title ?? entry.key}</strong>
            </label>
            <p>
              {COPY[entry.key]?.description}
              {entry.granted ? ' An admin turned this on for you.' : ''}
              {!entry.available && !entry.granted ? ' Not open for opt-in right now.' : ''}
            </p>
          </li>
        ))}
      </ul>
      <p data-testid="new-editor-state">
        The new editor is <strong>{editorOn ? 'on' : 'off'}</strong> for you.
      </p>
    </div>
  )
}
