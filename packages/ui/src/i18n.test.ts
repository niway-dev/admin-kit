import { describe, expect, it } from 'vitest'
import { LOCALES, createTranslator, forbiddenReasonKey } from './i18n'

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

  it('has a forbidden reason for every built-in policy in every locale', () => {
    for (const policy of [
      'admin-since',
      'role',
      'users',
      'email-domains',
      'ip-allowlist',
      'url-token',
      'sso-group',
    ]) {
      const key = forbiddenReasonKey(policy)
      expect(key, policy).not.toBeNull()
      for (const locale of LOCALES) {
        const text = createTranslator(locale)(key!)
        expect(text.length, `${locale} ${policy}`).toBeGreaterThan(0)
        if (locale === 'es') expect(text).not.toBe(createTranslator('en')(key!))
      }
    }
    expect(createTranslator('en')('panel.forbidden.admin-since')).toBe(
      'Your account is not an admin.',
    )
    expect(createTranslator('es')('panel.forbidden.admin-since')).toBe(
      'Tu cuenta no es administradora.',
    )
  })

  it('has no reason text for a custom policy id', () => {
    expect(forbiddenReasonKey('ops-hours')).toBeNull()
    expect(forbiddenReasonKey('constructor')).toBeNull()
    expect(forbiddenReasonKey(undefined)).toBeNull()
  })
})
