import type { Config } from './config'
import type { CatalogLayout, ParsedFile } from './loader'

import { KanjouAggregateBuildError, KanjouBuildError, KanjouLoadError } from './errors'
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

export function diffKeySets(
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

export function diffNamespaceSets(
  baseNamespaces: ReadonlySet<string>,
  targetNamespaces: ReadonlySet<string>,
): { missingNamespaces: string[]; extraNamespaces: string[] } {
  const missingNamespaces: string[] = []
  const extraNamespaces: string[] = []

  for (const ns of baseNamespaces) {
    if (!targetNamespaces.has(ns)) missingNamespaces.push(ns)
  }
  for (const ns of targetNamespaces) {
    if (!baseNamespaces.has(ns)) extraNamespaces.push(ns)
  }

  missingNamespaces.sort(compareStrings)
  extraNamespaces.sort(compareStrings)
  return { missingNamespaces, extraNamespaces }
}

function toBuildErrors(reason: unknown, fallbackPath: string): KanjouBuildError[] {
  if (reason instanceof KanjouAggregateBuildError) return [...reason.errors]
  if (reason instanceof KanjouBuildError) return [reason]
  return [
    new KanjouLoadError(reason instanceof Error ? reason.message : String(reason), fallbackPath, {
      cause: reason,
    }),
  ]
}

async function loadFilesSettled(
  files: readonly ParsedFile[],
): Promise<Map<string, Record<string, string>>> {
  const settled = await Promise.allSettled(
    files.map(async (file) => [file.absolute, await load(file)] as const),
  )

  const errors: KanjouBuildError[] = []
  const loaded = new Map<string, Record<string, string>>()

  for (let i = 0; i < settled.length; i++) {
    const outcome = settled[i]
    const file = files[i]
    if (!outcome || !file) continue
    if (outcome.status === 'rejected') {
      errors.push(...toBuildErrors(outcome.reason, file.absolute))
    } else {
      const [filePath, messages] = outcome.value
      loaded.set(filePath, messages)
    }
  }

  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new KanjouAggregateBuildError(errors)

  return loaded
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

    const otherFiles = localeFiles.filter((file) => file.name !== config.baseLocale)
    const loadedByPath = await loadFilesSettled([baseFile, ...otherFiles])
    const baseMessages = loadedByPath.get(baseFile.absolute) ?? {}
    const baseKeys = new Set(Object.keys(baseMessages))

    const localeDiffs: CompareLocaleDiff[] = []
    for (const file of otherFiles) {
      const messages = loadedByPath.get(file.absolute) ?? {}
      const { missingIds, extraIds } = diffKeySets(baseKeys, new Set(Object.keys(messages)))
      if (missingIds.length === 0 && extraIds.length === 0) continue
      localeDiffs.push({
        locale: file.name,
        missingNamespaces: [],
        extraNamespaces: [],
        files: [{ missingIds, extraIds }],
      })
    }

    localeDiffs.sort((a, b) => compareStrings(a.locale, b.locale))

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

  const baseNsSet = new Set(baseNsFiles.map((file) => file.name))
  const otherLocales = locales.filter((locale) => locale !== config.baseLocale).sort(compareStrings)

  const commonTargetFiles: ParsedFile[] = []
  for (const locale of otherLocales) {
    const targetFiles = localeNamespaces[locale] ?? []
    for (const file of targetFiles) {
      if (baseNsSet.has(file.name)) {
        commonTargetFiles.push(file)
      }
    }
  }

  const loadedByPath = await loadFilesSettled([...baseNsFiles, ...commonTargetFiles])

  const baseNsKeys = new Map<string, Set<string>>()
  for (const file of baseNsFiles) {
    const messages = loadedByPath.get(file.absolute) ?? {}
    baseNsKeys.set(file.name, new Set(Object.keys(messages)))
  }

  const localeDiffs: CompareLocaleDiff[] = []
  for (const locale of otherLocales) {
    const targetFiles = localeNamespaces[locale] ?? []
    const targetByName = new Map(targetFiles.map((file) => [file.name, file]))
    const { missingNamespaces, extraNamespaces } = diffNamespaceSets(
      baseNsSet,
      new Set(targetByName.keys()),
    )

    const commonFiles = targetFiles
      .filter((file) => baseNsKeys.has(file.name))
      .sort((a, b) => compareStrings(a.name, b.name))
    const fileDiffs: CompareFileDiff[] = []
    for (const file of commonFiles) {
      const baseKeys = baseNsKeys.get(file.name)
      if (!baseKeys) continue
      const messages = loadedByPath.get(file.absolute) ?? {}
      const { missingIds, extraIds } = diffKeySets(baseKeys, new Set(Object.keys(messages)))
      if (missingIds.length === 0 && extraIds.length === 0) continue
      fileDiffs.push({ namespace: file.name, missingIds, extraIds })
    }

    if (missingNamespaces.length === 0 && extraNamespaces.length === 0 && fileDiffs.length === 0) {
      continue
    }

    localeDiffs.push({
      locale,
      missingNamespaces,
      extraNamespaces,
      files: fileDiffs,
    })
  }

  return {
    baseLocale: config.baseLocale,
    layout,
    locales: localeDiffs,
    hasDifferences: localeDiffs.length > 0,
  }
}
