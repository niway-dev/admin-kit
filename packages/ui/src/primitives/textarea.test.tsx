// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FormField } from './input'
import { Textarea } from './textarea'

afterEach(cleanup)

describe('Textarea', () => {
  it('renders a textarea with rows, mono and change handling', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<Textarea aria-label="Body" onChange={onChange} />)
    const body = screen.getByRole('textbox', { name: 'Body' }) as HTMLTextAreaElement
    expect(body.tagName).toBe('TEXTAREA')
    expect(body.rows).toBe(3)
    await userEvent.type(body, 'Hello')
    expect(body.value).toBe('Hello')
    expect(onChange).toHaveBeenCalled()

    const plain = body.className
    rerender(<Textarea aria-label="Body" rows={6} mono />)
    const mono = screen.getByRole('textbox', { name: 'Body' }) as HTMLTextAreaElement
    expect(mono.rows).toBe(6)
    expect(mono.className).not.toBe(plain)
  })

  it('wires label, description and error state through FormField', () => {
    const { rerender } = render(
      <FormField label="Note" hint="Optional">
        <Textarea />
      </FormField>,
    )
    const note = screen.getByLabelText('Note') as HTMLTextAreaElement
    expect(note.tagName).toBe('TEXTAREA')
    const hint = screen.getByText('Optional')
    expect(note.getAttribute('aria-describedby')).toContain(hint.id)

    rerender(
      <FormField label="Note" hint="Optional" error="Required">
        <Textarea />
      </FormField>,
    )
    const invalid = screen.getByLabelText('Note') as HTMLTextAreaElement
    expect(invalid.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Required')).toBeTruthy()
    expect(screen.queryByText('Optional')).toBeNull()
  })
})
