import * as stylex from '@stylexjs/stylex'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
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
  /**
   * The share code the visitor arrived with, e.g. from `?ref=`. Used by a
   * backend with `referrals`; the server ignores a code it does not know and
   * answers the same either way. @experimental
   */
  referral?: string
  /**
   * The hidden bot-trap field. Match the backend's `honeypotField` if you
   * renamed it; the server does not publish it. Default: `website`.
   */
  honeypotField?: string
  /**
   * Called after the server accepts the email. The server answers the same
   * whether the email is new or already on the list, so nobody can use the
   * form to learn who signed up.
   */
  onJoined?: () => void
  /**
   * A captcha token the page already holds. It is sent in the
   * `x-captcha-response` header, which Better Auth's `captcha()` plugin and
   * the kit's captcha providers read. Tokens are single-use: give the form a
   * new one after each submit (`onJoined` or a failed attempt). @experimental
   */
  captchaToken?: string
  /**
   * Renders your captcha widget (Turnstile, reCAPTCHA…) above the submit
   * button; the kit ships no widget script. Call `onToken` with the token, or
   * `null` when it expires. Tokens are single-use, so after every submit the
   * form forgets the token and bumps `attempt`: use it as the widget's `key`
   * to get a fresh one. Submitting without a token shows an error and sends
   * nothing. @experimental
   */
  renderCaptcha?: (props: { onToken: (token: string | null) => void; attempt: number }) => ReactNode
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
export function WaitlistForm({
  client: clientProp,
  source,
  referral,
  honeypotField = 'website',
  onJoined,
  captchaToken,
  renderCaptcha,
}: WaitlistFormProps) {
  const kit = useAdminKit()
  const { t, locale, accent, theme } = kit
  const waitlist = (clientProp ?? kit.client)?.waitlist

  const [schema, setSchema] = useState<WaitlistFields | null>(null)
  const [values, setValues] = useState<Values>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [state, setState] = useState<'idle' | 'sending' | 'joined' | 'failed'>('idle')
  const [widgetToken, setWidgetToken] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!waitlist) return
    let cancelled = false
    void waitlist.fields().then((result) => {
      if (cancelled) return
      // A backend without the fields endpoint still gets an email-only form.
      setSchema(result.data ?? { fields: [] })
    })
    return () => {
      cancelled = true
    }
  }, [waitlist])

  if (!waitlist) return null

  const receiveToken = (token: string | null) => {
    setWidgetToken(token)
    if (!token) return
    setErrors((current) => {
      if (!('captcha' in current)) return current
      const { captcha: _solved, ...rest } = current
      return rest
    })
  }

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
    const token = captchaToken || widgetToken
    if (renderCaptcha && !token) next.captcha = t('form.captchaRequired')
    setErrors(next)
    if (Object.keys(next).length > 0) return

    const body: Record<string, unknown> = {
      email,
      locale,
      [honeypotField]: String(values[honeypotField] ?? ''),
    }
    if (source) body.source = source
    if (referral) body.referral = referral
    for (const field of schema.fields) {
      const payload = toPayload(field, values[field.name])
      if (payload !== undefined) body[field.name] = payload
    }

    setState('sending')
    const result = token
      ? await waitlist.join(body as { email: string }, { captchaToken: token })
      : await waitlist.join(body as { email: string })
    if (renderCaptcha) {
      // The token was spent on this request; the widget must issue a new one.
      setWidgetToken(null)
      setAttempt((n) => n + 1)
    }
    if (result.error) {
      setState('failed')
      return
    }
    setState('joined')
    onJoined?.()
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
              name={honeypotField}
              value={String(values[honeypotField] ?? '')}
              onChange={(e) => set(honeypotField, e.target.value)}
            />
          </label>
        </div>

        {renderCaptcha ? renderCaptcha({ onToken: receiveToken, attempt }) : null}

        <Button type="submit" variant="primary" loading={sending} fullWidth>
          {sending ? t('form.submitting') : t('form.submit')}
        </Button>

        <div role="status" aria-live="polite">
          {errors.captcha ? (
            <Status icon="circle-alert" tone="danger">
              {errors.captcha}
            </Status>
          ) : null}
          {state === 'joined' ? (
            <Status icon="circle-check" tone="success">
              {t('form.joined')}
            </Status>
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
