import * as stylex from '@stylexjs/stylex'
import { useEffect, useId, useRef, useState } from 'react'
import { useAdminKit } from '../context'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { IconButton } from './icon-button'
import { shared } from './shared'

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.s3,
    minWidth: 0,
    maxWidth: '100%',
    fontFamily: font.core,
  },
  label: {
    fontSize: typeScale.captionSize,
    fontWeight: weight.medium,
    color: color.textPrimary,
    lineHeight: typeScale.captionLine,
  },
  box: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    minWidth: 0,
    minHeight: 42,
    paddingInlineStart: 14,
    paddingInlineEnd: space.s2,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderStrong,
    borderRadius: radius.md,
  },
  boxError: { borderColor: color.danger },
  value: {
    flexGrow: 1,
    minWidth: 0,
    width: '100%',
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: 'transparent',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'inherit',
    fontSize: typeScale.bodySmSize,
    color: color.textPrimary,
  },
  mono: { fontFamily: font.mono, fontSize: typeScale.captionSize },
  error: {
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.dangerText,
  },
})

/** @experimental */
export type CopyFieldProps = {
  value: string
  label?: string
  /** The accessible name of the button. Defaults to the translated "Copy". */
  copyLabel?: string
  /** Announced after a copy. Defaults to the translated "Copied". */
  copiedLabel?: string
  /** For IDs, keys and URLs. */
  mono?: boolean
}

const SHOWN_MS = 2000

/**
 * A read-only value, such as a sign-up link or an ID, and a button that copies
 * it.
 *
 * @experimental
 */
export function CopyField({ value, label, copyLabel, copiedLabel, mono }: CopyFieldProps) {
  const { t } = useAdminKit()
  const labelId = useId()
  const inputId = useId()
  const [result, setResult] = useState<{ value: string; ok: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
    }
  }, [])

  async function copy() {
    let ok = true
    try {
      // `clipboard` is missing on a page served over plain HTTP.
      await navigator.clipboard.writeText(value)
    } catch {
      ok = false
    }
    if (!mounted.current) return
    clearTimeout(timer.current)
    setResult({ value, ok })
    timer.current = setTimeout(() => setResult(null), SHOWN_MS)
  }

  // A result is about the value that was copied, not one that replaced it.
  const current = result?.value === value ? result : null
  const status = !current
    ? ''
    : current.ok
      ? (copiedLabel ?? t('common.copied'))
      : t('common.copyFailed')

  const failed = Boolean(current && !current.ok)
  const copyButtonLabel = copyLabel ?? t('common.copy')

  return (
    <div {...stylex.props(styles.root)}>
      {label ? (
        <label id={labelId} htmlFor={inputId} {...stylex.props(styles.label)}>
          {label}
        </label>
      ) : null}
      <div
        {...stylex.props(
          styles.box,
          shared.transition,
          shared.glassCard,
          failed && styles.boxError,
        )}
      >
        <input
          id={inputId}
          type="text"
          readOnly
          value={value}
          title={value}
          aria-label={label ? undefined : copyButtonLabel}
          onFocus={(event) => event.currentTarget.select()}
          {...stylex.props(styles.value, shared.focusRing, mono && styles.mono)}
        />
        <IconButton
          icon={current ? (current.ok ? 'check' : 'circle-alert') : 'copy'}
          label={copyButtonLabel}
          aria-describedby={label ? labelId : undefined}
          size="sm"
          tooltip={false}
          onClick={() => void copy()}
        />
      </div>
      {failed ? (
        <span aria-hidden="true" {...stylex.props(styles.error)}>
          {status}
        </span>
      ) : null}
      <span role="status" {...stylex.props(shared.hidden)}>
        {status}
      </span>
    </div>
  )
}
