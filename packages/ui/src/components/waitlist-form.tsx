import * as stylex from '@stylexjs/stylex'
import { useEffect, useState, type FormEvent } from 'react'
import type { FieldDescriptor } from '@admin-kit/core/client'
import type { WaitlistFields } from '@admin-kit/waitlist/client'
import type { AdminKitClient } from '../client'
import { Button } from '../primitives/button'
import { Checkbox } from '../primitives/checkbox'
import { Skeleton } from '../primitives/display'
import { Icon, type IconName } from '../primitives/icon'
import { FormField, Input } from '../primitives/input'
import { Select } from '../primitives/select'
import { useAdminKit } from '../context'
import { ThemeRoot } from '../theme'
import { color, font, space, typeScale } from '../tokens.stylex'

const styles = stylex.create({
  form: { display: 'flex', flexDirection: 'column', gap: space.lg, margin: 0, maxWidth: 420 },
  trap: { position: 'absolute', insetInlineStart: -10000, width: 1, height: 1, overflow: 'hidden' },
  loading: { display: 'flex', flexDirection: 'column', gap: space.lg, maxWidth: 420 },
  status: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    margin: 0,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    lineHeight: typeScale.bodySmLine,
    color: color.textPrimary,
  },
  statusSuccess: { color: color.positiveText },
  statusDanger: { color: color.dangerText },
})

function Status({
  icon,
  tone,
  children,
}: {
  icon: IconName
  tone?: 'success' | 'danger'
  children: string
}) {
  return (
    <p
      {...stylex.props(
        styles.status,
        tone === 'success' && styles.statusSuccess,
        tone === 'danger' && styles.statusDanger,
      )}
    >
      <Icon name={icon} size={16} />
      {children}
    </p>
  )
}

export type WaitlistFormProps = {
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
  /** Stored with the entry, e.g. `landing` or `pricing`. */
  source?: string
  /** Called after the server accepts the email, joined now or before. */
  onJoined?: (result: { position: number; alreadyJoined: boolean }) => void
}

type Values = Record<string, string | boolean>

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The value to send for one input, or `undefined` to leave the field out. */
function toPayload(field: FieldDescriptor, value: string | boolean | undefined) {
  if (field.type === 'boolean') return value === true
  if (value === undefined || value === '') return undefined
  if (field.type === 'number') return Number(value)
  return value
}

/**
 * The public join form. Its inputs come from the `additionalFields` the
 * backend declared, so adding a field there adds an input here.
 */
export function WaitlistForm({ client: clientProp, source, onJoined }: WaitlistFormProps) {
  const kit = useAdminKit()
  const { t, locale, accent, theme } = kit
  const waitlist = (clientProp ?? kit.client)?.waitlist

  const [schema, setSchema] = useState<WaitlistFields | null>(null)
  const [values, setValues] = useState<Values>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [state, setState] = useState<'idle' | 'sending' | 'joined' | 'already' | 'failed'>('idle')
  const [position, setPosition] = useState(0)

  useEffect(() => {
    if (!waitlist) return
    let cancelled = false
    void waitlist.fields().then((result) => {
      if (cancelled) return
      // A backend without the fields endpoint still gets an email-only form.
      setSchema(result.data ?? { fields: [], honeypotField: 'website' })
    })
    return () => {
      cancelled = true
    }
  }, [waitlist])

  if (!waitlist) return null

  const set = (name: string, value: string | boolean) =>
    setValues((current) => ({ ...current, [name]: value }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!schema || !waitlist) return
    const next: Record<string, string> = {}
    const email = String(values.email ?? '').trim()
    if (!EMAIL.test(email)) next.email = t('form.invalidEmail')
    for (const field of schema.fields) {
      const value = values[field.name]
      if (field.required && field.type !== 'boolean' && (value === undefined || value === '')) {
        next[field.name] = t('form.required')
      }
    }
    setErrors(next)
    if (Object.keys(next).length > 0) return

    const body: Record<string, unknown> = {
      email,
      locale,
      [schema.honeypotField]: String(values[schema.honeypotField] ?? ''),
    }
    if (source) body.source = source
    for (const field of schema.fields) {
      const payload = toPayload(field, values[field.name])
      if (payload !== undefined) body[field.name] = payload
    }

    setState('sending')
    const result = await waitlist.join(body as { email: string })
    if (result.error) {
      setState('failed')
      return
    }
    setPosition(result.data.position)
    setState(result.data.alreadyJoined ? 'already' : 'joined')
    onJoined?.({ position: result.data.position, alreadyJoined: result.data.alreadyJoined })
  }

  if (!schema) {
    return (
      <ThemeRoot accent={accent} theme={theme}>
        <div {...stylex.props(styles.loading)} aria-busy="true" aria-label={t('common.loading')}>
          <Skeleton height={36} />
          <Skeleton height={36} />
        </div>
      </ThemeRoot>
    )
  }

  const sending = state === 'sending'
  return (
    <ThemeRoot accent={accent} theme={theme}>
      <form onSubmit={(e) => void submit(e)} noValidate {...stylex.props(styles.form)}>
        <FormField label={t('form.email')} name="email" error={errors.email}>
          <Input
            type="email"
            name="email"
            autoComplete="email"
            required
            value={String(values.email ?? '')}
            onChange={(e) => set('email', e.target.value)}
          />
        </FormField>

        {schema.fields.map((field) => (
          <FieldInput
            key={field.name}
            field={field}
            value={values[field.name]}
            error={errors[field.name]}
            onChange={(value) => set(field.name, value)}
            optionalLabel={t('form.optional')}
          />
        ))}

        <div aria-hidden="true" {...stylex.props(styles.trap)}>
          <label>
            Website
            <input
              type="text"
              tabIndex={-1}
              autoComplete="off"
              name={schema.honeypotField}
              value={String(values[schema.honeypotField] ?? '')}
              onChange={(e) => set(schema.honeypotField, e.target.value)}
            />
          </label>
        </div>

        <Button type="submit" variant="primary" loading={sending} fullWidth>
          {sending ? t('form.submitting') : t('form.submit')}
        </Button>

        <div role="status" aria-live="polite">
          {state === 'joined' ? (
            <Status icon="circle-check" tone="success">
              {t('form.joined', { position })}
            </Status>
          ) : null}
          {state === 'already' ? (
            <Status icon="info">{t('form.alreadyJoined', { position })}</Status>
          ) : null}
          {state === 'failed' ? (
            <Status icon="circle-alert" tone="danger">
              {t('form.failed')}
            </Status>
          ) : null}
        </div>
      </form>
    </ThemeRoot>
  )
}

function FieldInput({
  field,
  value,
  error,
  onChange,
  optionalLabel,
}: {
  field: FieldDescriptor
  value: string | boolean | undefined
  error?: string
  onChange: (value: string | boolean) => void
  optionalLabel: string
}) {
  const label = field.required ? field.label : `${field.label} (${optionalLabel})`

  if (field.type === 'boolean') {
    return (
      <Checkbox
        name={field.name}
        label={field.label}
        checked={value === true}
        onCheckedChange={(checked) => onChange(checked)}
      />
    )
  }

  if (field.type === 'enum') {
    return (
      <FormField label={label} name={field.name} error={error}>
        <Select
          name={field.name}
          aria-label={field.label}
          value={String(value ?? '')}
          onValueChange={onChange}
          options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
        />
      </FormField>
    )
  }

  const type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'
  return (
    <FormField label={label} name={field.name} error={error}>
      <Input
        type={type}
        name={field.name}
        required={field.required}
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
    </FormField>
  )
}
