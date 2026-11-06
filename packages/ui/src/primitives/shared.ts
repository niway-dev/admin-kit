import * as stylex from '@stylexjs/stylex'
import { color, motion } from '../tokens.stylex'

/** Pieces every interactive primitive shares, so none of them can forget one. */
export const shared = stylex.create({
  // The ring is a box-shadow; a transparent outline keeps a visible focus
  // indicator in forced-colors (high contrast) mode, where shadows disappear.
  focusRing: {
    outline: { default: 'none', ':focus-visible': '2px solid transparent' },
    outlineOffset: 2,
    boxShadow: { default: null, ':focus-visible': color.focusRing },
  },
  // The same ring for a wrapper whose inner control has the focus.
  focusField: {
    outline: { default: 'none', ':focus-within': '2px solid transparent' },
    borderColor: {
      default: color.borderSubtle,
      ':hover': color.borderStrong,
      ':focus-within': color.borderAccent,
    },
    boxShadow: { default: null, ':focus-within': color.focusRing },
  },
  transition: {
    transitionProperty: 'background-color, border-color, color, box-shadow, opacity, transform',
    transitionDuration: motion.fast,
    transitionTimingFunction: motion.easeOut,
  },
  hidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    borderWidth: 0,
  },
})
