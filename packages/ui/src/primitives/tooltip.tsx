import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import * as stylex from '@stylexjs/stylex'
import type { ReactElement, ReactNode } from 'react'
import { usePortalContainer } from '../theme'
import { color, font, layer, motion, radius, typeScale } from '../tokens.stylex'

const styles = stylex.create({
  positioner: { zIndex: layer.tooltip },
  popup: {
    boxSizing: 'border-box',
    maxWidth: 260,
    paddingBlock: 5,
    paddingInline: 8,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceInverse,
    color: color.textInverse,
    boxShadow: color.shadowMd,
    fontFamily: font.core,
    fontSize: typeScale.captionSize,
    lineHeight: 1.3,
    pointerEvents: 'none',
    opacity: { default: 1, '[data-starting-style]': 0, '[data-ending-style]': 0 },
    transitionProperty: 'opacity',
    transitionDuration: motion.fast,
    transitionTimingFunction: motion.easeOut,
  },
})

export type TooltipProps = {
  /** Plain text. A tooltip never holds an action. */
  label: ReactNode
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** The element that triggers it. It must accept a ref and DOM props. */
  children: ReactElement
}

/**
 * A near-black label on hover and on keyboard focus; Escape closes it. It
 * renders inside the themed root, so it follows the panel's scheme.
 */
export function Tooltip({ label, side = 'top', children }: TooltipProps) {
  const container = usePortalContainer()
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger delay={400} render={children} />
      <BaseTooltip.Portal container={container}>
        <BaseTooltip.Positioner side={side} sideOffset={6} {...stylex.props(styles.positioner)}>
          <BaseTooltip.Popup {...stylex.props(styles.popup)}>{label}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
