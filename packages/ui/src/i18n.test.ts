import { describe, expect, it } from 'vitest'
import { createTranslator } from './i18n'

describe('createTranslator', () => {
  it('fills placeholders and leaves unknown ones visible', () => {
    const t = createTranslator('en')
    expect(t('waitlist.page', { from: 1, to: 25, total: 130 })).toBe('1–25 of 130')
    expect(t('waitlist.page', { from: 1 })).toBe('1–{to} of {total}')
  })

  it('translates to Spanish', () => {
    const t = createTranslator('es')
    expect(t('waitlist.approve')).toBe('Aprobar')
    expect(t('form.joined', { position: 7 })).toBe('Estás en la lista. Tu lugar: #7.')
  })

  it('falls back to English for a locale it does not know', () => {
    expect(createTranslator('fr')('waitlist.approve')).toBe('Approve')
  })
})
