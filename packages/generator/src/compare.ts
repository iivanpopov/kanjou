import type { Config } from './config'
import type { CatalogLayout } from './loader'

import { KanjouLoadError } from './errors'
import { compareStrings, load, readAllLocales } from './loader'

export interface CompareFileDiff {
  readonly namespace?: string | undefined
  readonly missingIds: readonly string[]
  readonly extraIds: readonly string[]
}

export interface CompareLocaleDiff {
  readonly locale: string
  readonly missingNamespaces: readonly string[]
  readonly extraNamespaces: readonly string[]
  readonly files: readonly CompareFileDiff[]
}

export interface CompareResult {
  readonly baseLocale: string
  readonly layout: CatalogLayout
  readonly locales: readonly CompareLocaleDiff[]
  readonly hasDifferences: boolean
}

function diffKeySets(
  baseKeys: ReadonlySet<string>,
  targetKeys: ReadonlySet<string>,
): { missingIds: string[]; extraIds: string[] } {
  const missingIds: string[] = []
  const extraIds: string[] = []

  for (const key of baseKeys) {
    if (!targetKeys.has(key)) missingIds.push(key)
  }
  for (const key of targetKeys) {
    if (!baseKeys.has(key)) extraIds.push(key)
  }

  missingIds.sort(compareStrings)
  extraIds.sort(compareStrings)
  return { missingIds, extraIds }
}

export async function compareLocales(config: Config): Promise<CompareResult> {
  const { layout, locales, localeFiles, localeNamespaces } = await readAllLocales(config.localesDir)

  if (layout === 'flat') {
    const baseFile = localeFiles.find((file) => file.name === config.baseLocale)
    if (!baseFile) {
      throw new KanjouLoadError(
        `Base locale "${config.baseLocale}" not found in "${config.localesDir}"`,
        config.localesDir,
      )
    }

    const baseMessages = await load(baseFile)
    const baseKeys = new Set(Object.keys(baseMessages))

    const otherFiles = localeFiles.filter((file) => file.name !== config.baseLocale)
    const localeDiffs = (
      await Promise.all(
        otherFiles.map(async (file): Promise<CompareLocaleDiff | null> => {
          const messages = await load(file)
          const { missingIds, extraIds } = diffKeySets(baseKeys, new Set(Object.keys(messages)))
          if (missingIds.length === 0 && extraIds.length === 0) return null
          return {
            locale: file.name,
            missingNamespaces: [],
            extraNamespaces: [],
            files: [{ missingIds, extraIds }],
          }
        }),
      )
    ).filter((diff): diff is CompareLocaleDiff => diff !== null)

    return {
      baseLocale: config.baseLocale,
      layout,
      locales: localeDiffs,
      hasDifferences: localeDiffs.length > 0,
    }
  }

  const baseNsFiles = localeNamespaces[config.baseLocale]
  if (!baseNsFiles || baseNsFiles.length === 0) {
    throw new KanjouLoadError(
      `Base locale "${config.baseLocale}" not found in "${config.localesDir}"`,
      config.localesDir,
    )
  }

  const baseNsKeys = new Map<string, Set<string>>()
  await Promise.all(
    baseNsFiles.map(async (file) => {
      const messages = await load(file)
      baseNsKeys.set(file.name, new Set(Object.keys(messages)))
    }),
  )

  const otherLocales = locales.filter((locale) => locale !== config.baseLocale)
  const localeDiffs = (
    await Promise.all(
      otherLocales.map(async (locale): Promise<CompareLocaleDiff | null> => {
        const targetFiles = localeNamespaces[locale] ?? []
        const targetByName = new Map(targetFiles.map((file) => [file.name, file]))

        const missingNamespaces: string[] = []
        const extraNamespaces: string[] = []

        for (const ns of baseNsKeys.keys()) {
          if (!targetByName.has(ns)) missingNamespaces.push(ns)
        }
        for (const ns of targetByName.keys()) {
          if (!baseNsKeys.has(ns)) extraNamespaces.push(ns)
        }
        missingNamespaces.sort(compareStrings)
        extraNamespaces.sort(compareStrings)

        const commonFiles = targetFiles.filter((file) => baseNsKeys.has(file.name))
        const fileDiffs = (
          await Promise.all(
            commonFiles.map(async (file): Promise<CompareFileDiff | null> => {
              const messages = await load(file)
              const baseKeys = baseNsKeys.get(file.name)
              if (!baseKeys) return null
              const { missingIds, extraIds } = diffKeySets(baseKeys, new Set(Object.keys(messages)))
              if (missingIds.length === 0 && extraIds.length === 0) return null
              return { namespace: file.name, missingIds, extraIds }
            }),
          )
        ).filter((diff): diff is CompareFileDiff => diff !== null)

        if (
          missingNamespaces.length === 0 &&
          extraNamespaces.length === 0 &&
          fileDiffs.length === 0
        ) {
          return null
        }

        return {
          locale,
          missingNamespaces,
          extraNamespaces,
          files: fileDiffs,
        }
      }),
    )
  ).filter((diff): diff is CompareLocaleDiff => diff !== null)

  return {
    baseLocale: config.baseLocale,
    layout,
    locales: localeDiffs,
    hasDifferences: localeDiffs.length > 0,
  }
}
