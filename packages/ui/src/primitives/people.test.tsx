// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThemeRoot } from '../theme'
import { ActionMenu } from './action-menu'
import { Avatar } from './avatar'
import { CopyField } from './copy-field'
import { ActionBanner, EntityList, EntityRow } from './entity-list'
import { Meter } from './meter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Avatar', () => {
  it.each([
    [{ name: 'ada king lovelace' }, 'AL'],
    [{ name: 'Ada' }, 'A'],
    [{ name: '  ', email: 'grace@example.com' }, 'G'],
    [{ name: null, email: null }, '?'],
  ])('draws initials for %o', (props, expected) => {
    const { container } = render(<Avatar {...props} />)
    expect(container.textContent).toBe(expected)
    expect(container.firstElementChild!.getAttribute('aria-hidden')).toBe('true')
  })

  it('shows a safe picture, falls back when it fails and tries a new one', () => {
    const { container, rerender } = render(<Avatar name="Ada" src="/ada.png" />)
    const image = container.querySelector('img')!
    expect(image.getAttribute('src')).toBe('/ada.png')
    fireEvent.error(image)
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toBe('A')
    rerender(<Avatar name="Ada" src="/ada-2.png" />)
    expect(container.querySelector('img')!.getAttribute('src')).toBe('/ada-2.png')
  })

  it('never loads an unsafe URL, and is named when it has a label', () => {
    const { container } = render(<Avatar name="Ada" src="javascript:alert(1)" label="Ada" />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'Ada' }).getAttribute('aria-hidden')).toBeNull()
  })
})

describe('Meter', () => {
  it.each([
    [50, 200, '50', '25%'],
    [500, 200, '200', '100%'],
    [-5, 200, '0', '0%'],
    [5, 0, '0', '0%'],
    [Number.NaN, 10, '0', '0%'],
  ])('keeps %d of %d within the bar', (value, max, now, width) => {
    render(<Meter value={value} max={max} label="Storage" />)
    const meter = screen.getByRole('meter', { name: 'Storage' })
    expect(meter.getAttribute('aria-valuenow')).toBe(now)
    expect(meter.getAttribute('aria-valuemin')).toBe('0')
    expect(meter.getAttribute('aria-valuemax')).toBe(String(max))
    expect((meter.firstElementChild as HTMLElement).getAttribute('style')).toContain(width)
  })

  it('is named without a label and reads a text detail', () => {
    render(<Meter value={0} max={250} detail="0 B of 250 MB" compact />)
    const meter = screen.getByRole('meter', { name: 'Usage' })
    expect(meter.getAttribute('aria-valuetext')).toBe('0 B of 250 MB')
  })
})

describe('ActionMenu', () => {
  it('opens in the theme root and runs an item without its clicks reaching the row', async () => {
    const row = vi.fn()
    const edit = vi.fn()
    const remove = vi.fn()
    const { container } = render(
      <ThemeRoot>
        <div onClick={row}>
          <ActionMenu
            label="Actions for Ada"
            items={[
              { id: 'edit', label: 'Edit', icon: 'eye', onSelect: edit },
              { id: 'remove', label: 'Remove', tone: 'danger', disabled: true, onSelect: remove },
            ]}
          />
        </div>
      </ThemeRoot>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Ada' }))
    const menu = await screen.findByRole('menu')
    expect(container.querySelector('[data-admin-kit]')!.contains(menu)).toBe(true)
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    expect(remove).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(edit).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    // Neither does opening it again and closing it from the keyboard.
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Ada' }))
    await screen.findByRole('menu')
    await userEvent.keyboard('{Escape}')
    expect(row).not.toHaveBeenCalled()
  })

  it('does not open while disabled', async () => {
    render(<ActionMenu label="Actions" disabled items={[]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('CopyField', () => {
  it('copies the value, says so, and goes back after two seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const write = vi.spyOn(navigator.clipboard, 'writeText')
    render(<CopyField label="Sign-up link" value="https://example.com/join" mono />)
    const button = screen.getByRole('button', { name: 'Copy' })
    await user.click(button)
    expect(write).toHaveBeenCalledWith('https://example.com/join')
    expect(screen.getByRole('status').textContent).toBe('Copied')
    await act(() => vi.advanceTimersByTimeAsync(2100))
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('does not claim a copy the clipboard refused', async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    render(<CopyField value="abc" copyLabel="Copy ID" copiedLabel="ID copied" />)
    await user.click(screen.getByRole('button', { name: 'Copy ID' }))
    expect(screen.getByRole('status').textContent).toBe('Couldn’t copy')
  })
})

describe('ActionBanner', () => {
  it('draws its text and actions', () => {
    render(
      <ActionBanner
        tone="accent"
        title="Invite people"
        description="Share the link"
        actions={<button type="button">Copy link</button>}
      />,
    )
    expect(screen.getByText('Invite people')).toBeTruthy()
    expect(screen.getByText('Share the link')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
  })
})

describe('EntityList', () => {
  it('lists rows, and shows loading and empty states', () => {
    const { rerender } = render(
      <EntityList aria-label="People" empty="Nobody yet">
        <EntityRow title="Ada" subtitle="ada@example.com" meta="Pro" selected />
      </EntityList>,
    )
    expect(screen.getByRole('list', { name: 'People' })).toBeTruthy()
    expect(screen.getByRole('listitem').getAttribute('aria-current')).toBe('true')
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<EntityList empty="Nobody yet">{[]}</EntityList>)
    expect(screen.getByText('Nobody yet')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    rerender(<EntityList loading>{null}</EntityList>)
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeTruthy()
  })

  it('opens a row from the row or the keyboard, but not from its actions', async () => {
    const open = vi.fn()
    const resend = vi.fn()
    const menu = vi.fn()
    render(
      <ThemeRoot>
        <EntityList>
          <EntityRow
            leading={<Avatar name="Ada" />}
            title="Ada"
            badge={<span>Active</span>}
            onClick={open}
            actions={
              <>
                <button type="button" onClick={resend}>
                  Resend
                </button>
                <ActionMenu label="More" items={[{ id: 'a', label: 'Edit', onSelect: menu }]} />
              </>
            }
          />
        </EntityList>
      </ThemeRoot>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Resend' }))
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    expect(resend).toHaveBeenCalledOnce()
    expect(menu).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()

    await userEvent.click(screen.getByText('Active'))
    expect(open).toHaveBeenCalledTimes(1)
    screen.getByRole('button', { name: 'Ada' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(open).toHaveBeenCalledTimes(2)
  })
})
