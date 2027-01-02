import {
  ConfirmDialog,
  FormField,
  Input,
  Select,
  Stack,
  Textarea,
  useAdminKit,
} from '@admin-kit/ui'
import { useEffect, useState } from 'react'
import { formatInstant } from './format'

/** What the admin chose for a block. Both are left out when empty or permanent. */
export type Block = { reason?: string; expiresAt?: string }

const HOUR = 3_600_000
const LENGTHS = { hour: HOUR, day: 24 * HOUR, week: 7 * 24 * HOUR } as const
const DURATIONS = ['permanent', 'hour', 'day', 'week', 'custom'] as const
type Duration = (typeof DURATIONS)[number]

/** How often the shown end of a preset block follows the clock. */
const TICK = 15_000

/** The confirmation of a block: why, and until when. */
export function BlockDialog({
  open,
  name,
  canSetExpiry,
  onClose,
  onConfirm,
}: {
  open: boolean
  name: string
  /** Without it the directory only blocks until someone unblocks. */
  canSetExpiry: boolean
  onClose: () => void
  /** Throws so the dialog stays open and shows why. */
  onConfirm: (block: Block) => void | Promise<void>
}) {
  const { t, locale } = useAdminKit()
  const [reason, setReason] = useState('')
  const [duration, setDuration] = useState<Duration>('permanent')
  const [custom, setCustom] = useState('')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!open) return
    setReason('')
    setDuration('permanent')
    setCustom('')
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), TICK)
    return () => clearInterval(timer)
  }, [open])

  const chosen = canSetExpiry ? duration : 'permanent'
  // A `datetime-local` value has no zone: `Date` reads it in the admin's own.
  const picked = custom ? new Date(custom) : null
  const end =
    chosen === 'permanent' ? null : chosen === 'custom' ? picked : new Date(now + LENGTHS[chosen])
  // The instant shown is the instant sent.
  const ends =
    end && !Number.isNaN(end.getTime())
      ? t('people.blockDialog.ends', { date: formatInstant(end, locale) })
      : undefined

  async function confirm() {
    let expiresAt: string | undefined
    if (chosen !== 'permanent') {
      if (!end || Number.isNaN(end.getTime())) throw new Error(t('people.blockDialog.errorDate'))
      if (end.getTime() <= Date.now()) throw new Error(t('people.blockDialog.errorPast'))
      expiresAt = end.toISOString()
    }
    const why = reason.trim()
    await onConfirm({ ...(why ? { reason: why } : {}), ...(expiresAt ? { expiresAt } : {}) })
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t('people.confirm.blocked.title')}
      description={t(
        chosen === 'permanent' ? 'people.confirm.blocked.body' : 'people.blockDialog.bodyTimed',
        { name },
      )}
      confirmLabel={t('people.block')}
      cancelLabel={t('common.cancel')}
      tone="danger"
      onConfirm={confirm}
      resetKey={JSON.stringify([reason, duration, custom])}
    >
      <Stack gap="md">
        <FormField label={t('people.blockDialog.reason')} hint={t('people.blockDialog.reasonHint')}>
          <Textarea
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
        {canSetExpiry ? (
          <FormField
            label={t('people.blockDialog.until')}
            hint={chosen === 'custom' ? undefined : ends}
          >
            <Select
              aria-label={t('people.blockDialog.until')}
              value={duration}
              options={DURATIONS.map((value) => ({
                value,
                label: t(`people.blockDialog.${value}`),
              }))}
              onValueChange={setDuration}
            />
          </FormField>
        ) : null}
        {chosen === 'custom' ? (
          <FormField label={t('people.blockDialog.customLabel')} hint={ends}>
            <Input
              type="datetime-local"
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
            />
          </FormField>
        ) : null}
      </Stack>
    </ConfirmDialog>
  )
}
