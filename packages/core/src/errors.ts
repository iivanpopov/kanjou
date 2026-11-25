/* oxlint-disable max-classes-per-file */
export class KanjouError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'KanjouError'
  }
}

export interface KanjouFormatErrorDetails {
  readonly code: string
  readonly messageId: string
  readonly locale: string
}

export class KanjouFormatError extends KanjouError {
  readonly code: string
  readonly locale: string
  readonly messageId: string

  constructor(message: string, details: KanjouFormatErrorDetails, options?: ErrorOptions) {
    super(message, options)
    this.name = 'KanjouFormatError'
    this.code = details.code
    this.locale = details.locale
    this.messageId = details.messageId
  }
}
