import { KanjouBuildError } from './kanjou-build-error'

export type ConfigErrorSource = 'config-file' | 'inline-options'

export class KanjouConfigError extends KanjouBuildError {
  readonly configPath: string | undefined
  readonly source: ConfigErrorSource | undefined

  constructor(
    message: string,
    configPath?: string,
    options?: ErrorOptions & { source?: ConfigErrorSource | undefined },
  ) {
    super(message, options)
    this.name = 'KanjouConfigError'
    this.configPath = configPath
    this.source = options?.source
  }
}
