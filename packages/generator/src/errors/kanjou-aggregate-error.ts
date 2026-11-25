import { KanjouBuildError } from './kanjou-build-error'

export class KanjouAggregateBuildError extends KanjouBuildError {
  readonly errors: readonly KanjouBuildError[]

  constructor(errors: readonly KanjouBuildError[], message?: string) {
    super(message ?? errors.map((err) => err.message).join('\n'))
    this.name = 'KanjouAggregateBuildError'
    this.errors = errors
  }
}
