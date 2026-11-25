import { KanjouBuildError } from './kanjou-build-error'

export class KanjouLoadError extends KanjouBuildError {
  readonly path: string

  constructor(message: string, targetPath: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'KanjouLoadError'
    this.path = targetPath
  }
}
