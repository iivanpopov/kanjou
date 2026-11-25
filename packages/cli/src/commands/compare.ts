import type { CompareResult } from '@kanjou/generator'

import { compareLocales, getConfig } from '@kanjou/generator'
import consola from 'consola'

export async function compare(): Promise<CompareResult> {
  const config = getConfig({}, process.cwd())
  const result = await compareLocales(config)
  if (!result.hasDifferences) return result

  for (const localeDiff of result.locales) {
    const lines: string[] = []
    for (const ns of localeDiff.missingNamespaces) {
      lines.push(`  missing namespace "${ns}" from ${result.baseLocale}`)
    }
    for (const ns of localeDiff.extraNamespaces) {
      lines.push(`  extra namespace "${ns}" not in ${result.baseLocale}`)
    }
    for (const fileDiff of localeDiff.files) {
      const prefix = fileDiff.namespace ? `[${fileDiff.namespace}] ` : ''
      for (const id of fileDiff.missingIds) {
        lines.push(`  ${prefix}missing "${id}" from ${result.baseLocale}`)
      }
      for (const id of fileDiff.extraIds) {
        lines.push(`  ${prefix}extra "${id}" not in ${result.baseLocale}`)
      }
    }
    if (lines.length > 0) {
      consola.log(`${localeDiff.locale}\n${lines.join('\n')}`)
    }
  }

  return result
}
