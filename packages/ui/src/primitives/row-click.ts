import type { MouseEvent } from 'react'

/**
 * A click inside one of these does its own thing and does not open the row. The
 * selection and actions cells are marked so a near miss on their controls does
 * not open it either.
 */
const OWN_ACTION = [
  'button, a, input, textarea, select, label, summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[data-row-ignore]',
  ...[
    'button',
    'checkbox',
    'combobox',
    'link',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'radio',
    'slider',
    'spinbutton',
    'switch',
    'tab',
    'textbox',
  ].map((role) => `[role="${role}"]`),
].join(', ')

/**
 * Whether a click on a clickable row should open it: not one on a control inside
 * the row, and not one React bubbled out of a portal.
 */
export function isRowClick(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target
  const row = event.currentTarget
  // React bubbles clicks out of portals, so a dialog or menu opened from a row
  // lands here although it is not inside the row.
  if (!(target instanceof Element) || !row.contains(target)) return false
  // Only a control inside the row counts; `closest` also walks past it.
  const control = target.closest(OWN_ACTION)
  return !(control && row.contains(control))
}
