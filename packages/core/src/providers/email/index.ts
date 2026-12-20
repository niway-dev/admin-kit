/**
 * First-party email providers for the kit's `EmailPort`. None of them imports
 * a Node built-in or an SDK.
 *
 * @experimental
 */
export * from './cloudflare'
export * from './memory'
export * from './resend'
export * from './smtp'
export type { EmailMessage, EmailPort, EmailSendResult } from '../../ports'
