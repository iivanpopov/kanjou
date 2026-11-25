import { KanjouBuildError } from '@kanjou/generator'
import fs from 'node:fs/promises'
import path from 'node:path'

export interface KanjouCliErrorContext {
  localesDir?: string | undefined
  tsconfigPath?: string | undefined
}

export class KanjouCliError extends KanjouBuildError {
  readonly localesDir: string | undefined
  readonly tsconfigPath: string | undefined

  constructor(message: string, context: KanjouCliErrorContext = {}, options?: ErrorOptions) {
    super(message, options)
    this.name = 'KanjouCliError'
    this.localesDir = context.localesDir
    this.tsconfigPath = context.tsconfigPath
  }
}

export async function createMissingBaseLocaleError(
  baseLocale: string,
  localesDir: string,
): Promise<KanjouCliError> {
  const resolvedDir = path.resolve(localesDir)

  try {
    const stats = await fs.stat(resolvedDir)
    if (!stats.isDirectory()) {
      return new KanjouCliError(
        `Base locale "${baseLocale}" not found in "${resolvedDir}": localesDir is not a directory`,
        { localesDir: resolvedDir },
      )
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return new KanjouCliError(
      `Base locale "${baseLocale}" not found in "${resolvedDir}": ${reason}`,
      { localesDir: resolvedDir },
      { cause: err },
    )
  }

  try {
    const entries = await fs.readdir(resolvedDir)
    const reason =
      entries.length === 0
        ? 'locales directory is empty'
        : `no "${baseLocale}" locale file or directory exists`
    return new KanjouCliError(
      `Base locale "${baseLocale}" not found in "${resolvedDir}": ${reason}`,
      { localesDir: resolvedDir },
    )
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return new KanjouCliError(
      `Base locale "${baseLocale}" not found in "${resolvedDir}": ${reason}`,
      { localesDir: resolvedDir },
      { cause: err },
    )
  }
}
