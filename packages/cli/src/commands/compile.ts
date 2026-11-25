import { Generator, getConfig } from '@kanjou/generator'
import consola from 'consola'

import { createMissingBaseLocaleError } from '../errors.ts'

export async function compile(): Promise<void> {
  const config = getConfig({}, process.cwd())

  const generator = new Generator(config)

  const results = await generator.compile()

  if (results.length === 0) {
    throw await createMissingBaseLocaleError(config.baseLocale, config.localesDir)
  }

  results.forEach((result) => {
    consola.success(`${result.inputFile} -> ${result.outputFile}`)
  })
}
