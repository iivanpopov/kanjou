export class KanjouError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'KanjouError'
  }
}

export const isKanjouError = (err: unknown): err is KanjouError => err instanceof KanjouError
