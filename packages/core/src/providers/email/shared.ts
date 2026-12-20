import type { EmailMessage } from '../../ports'

/** The recipients as a non-empty list. */
export function recipients(message: EmailMessage): string[] {
  const to = typeof message.to === 'string' ? [message.to] : [...message.to]
  if (to.length === 0) throw new Error('admin-kit: an email needs at least one recipient')
  return to
}

/** The sender: the message's own, else the provider default. */
export function sender(message: EmailMessage, defaultFrom: string | undefined, provider: string) {
  const from = message.from ?? defaultFrom
  if (!from)
    throw new Error(`admin-kit: ${provider} needs a from address (message.from or defaultFrom)`)
  return from
}

export function assertBody(message: EmailMessage) {
  if (!message.html && !message.text) {
    throw new Error('admin-kit: an email needs an html or a text body')
  }
}
