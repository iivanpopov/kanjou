import { Generator, getConfig } from '@kanjou/generator'
import consola from 'consola'

import { createMissingBaseLocaleError } from '../errors.ts'

export async function generate(): Promise<void> {
  const config = getConfig({}, process.cwd())

  if (config.dts === false) return

  const generator = new Generator(config)
  const emittedFiles = await generator.emitDts()

  if (emittedFiles.length === 0) {
    throw await createMissingBaseLocaleError(config.baseLocale, config.localesDir)
  }

  emittedFiles.forEach((file) => {
    consola.success(`generated ${file}`)
  })
}
