import { createJiti } from 'jiti'
import fs from 'node:fs/promises'
import path from 'node:path'

import type { Config } from './config'

import { KanjouLoadError } from './errors'

export type CatalogLayout = 'flat' | 'namespace'

export interface ParsedFile {
  root: string
  dir: string
  base: string
  ext: string
  name: string
  absolute: string
  relative: string
}

export interface LocaleEntries {
  layout: CatalogLayout
  locales: string[]
  localeFiles: ParsedFile[]
  localeNamespaces: Record<string, ParsedFile[]>
}

export function parse(file: string): ParsedFile {
  const parsed = path.parse(file)
  return {
    root: parsed.root,
    dir: parsed.dir,
    base: parsed.base,
    ext: parsed.ext,
    name: parsed.name.normalize('NFC'),
    absolute: path.resolve(parsed.dir, parsed.base),
    relative: path.join(parsed.dir, parsed.base),
  }
}

const jiti = createJiti(import.meta.url, {
  moduleCache: false,
  tryNative: false,
  interopDefault: false,
})

export const LOCALE_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.js', '.mts', '.mjs'])
export const NAMESPACE_RE: RegExp = /^[a-z][a-z0-9_-]*$/
export const RESERVED_LOCALE_NAMES: ReadonlySet<string> = new Set([
  'locales',
  'namespaces',
  'namespace',
  'functions',
  'fn',
])

const ASCII_TOKEN_RE = /^[\x21-\x7E]+$/

export function compareStrings(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function isEnoentError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

export function canonicalizeLocale(raw: string, location?: string): string {
  const nfc = raw.normalize('NFC')
  const target = location ?? raw

  if (nfc.length === 0 || !ASCII_TOKEN_RE.test(nfc) || nfc.includes('_')) {
    throw new KanjouLoadError(
      `Invalid locale name "${raw}"${location ? ` (${location})` : ''}: must be a canonical BCP-47 tag`,
      target,
    )
  }

  if (RESERVED_LOCALE_NAMES.has(nfc) || RESERVED_LOCALE_NAMES.has(nfc.toLowerCase())) {
    throw new KanjouLoadError(
      `Reserved locale name "${raw}"${location ? ` (${location})` : ''} conflicts with virtual module routes`,
      target,
    )
  }

  const lower = nfc.toLowerCase()
  if (lower.startsWith('x-') || lower.startsWith('i-')) {
    throw new KanjouLoadError(
      `Unsupported locale tag "${raw}"${location ? ` (${location})` : ''}: private-use and grandfathered tags are not allowed`,
      target,
    )
  }

  let canonical: string | undefined
  try {
    canonical = Intl.getCanonicalLocales(nfc)[0]
  } catch (err) {
    throw new KanjouLoadError(
      `Invalid locale name "${raw}"${location ? ` (${location})` : ''}: ${err instanceof Error ? err.message : String(err)}`,
      target,
      { cause: err },
    )
  }

  if (!canonical || canonical !== nfc) {
    throw new KanjouLoadError(
      `Non-canonical locale name "${raw}"${location ? ` (${location})` : ''}: expected "${canonical ?? 'valid BCP-47 tag'}"`,
      target,
    )
  }

  return canonical
}

export function validateNamespaceName(raw: string, location?: string): string {
  const nfc = raw.normalize('NFC')
  if (!NAMESPACE_RE.test(nfc)) {
    throw new KanjouLoadError(
      `Invalid namespace name "${raw}"${location ? ` (${location})` : ''}: must match ${NAMESPACE_RE.source}`,
      location ?? raw,
    )
  }
  return nfc
}

export function validateReservedLocaleName(locale: string, location?: string): void {
  if (RESERVED_LOCALE_NAMES.has(locale)) {
    const suffix = location ? ` (${location})` : ''
    throw new KanjouLoadError(
      `Reserved locale name "${locale}"${suffix} conflicts with virtual module "virtual:kanjou/${locale}"`,
      location ?? locale,
    )
  }
}

export function validateReservedLocaleNames(
  localeFiles: readonly ParsedFile[],
  namespaceLocales: Iterable<string> = [],
  localesDir?: string,
): void {
  for (const file of localeFiles) {
    validateReservedLocaleName(file.name, file.relative)
  }
  for (const locale of namespaceLocales) {
    const dirPath = localesDir ? path.join(localesDir, locale) : locale
    validateReservedLocaleName(locale, dirPath)
  }
}

export async function load(file: ParsedFile | string): Promise<Record<string, string>> {
  const filePath = typeof file === 'string' ? path.resolve(file) : file.absolute
  let mod: unknown
  try {
    mod = await jiti.import(filePath)
  } catch (err) {
    throw new KanjouLoadError(
      `Failed to load locale file "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
      filePath,
      { cause: err },
    )
  }

  let result: unknown
  if (mod !== null && typeof mod === 'object' && 'default' in mod) {
    result = mod.default
  } else if (mod !== null && typeof mod === 'object' && '__esModule' in mod) {
    result = undefined
  } else {
    result = mod
  }

  if (result === null || result === undefined) return {}
  if (typeof result !== 'object') {
    throw new KanjouLoadError(
      `Invalid locale file "${filePath}": default export must be a plain object mapping message keys to strings`,
      filePath,
    )
  }

  const proto: unknown = Object.getPrototypeOf(result)
  if (proto !== Object.prototype && proto !== null) {
    throw new KanjouLoadError(
      `Invalid locale file "${filePath}": default export must be a plain object mapping message keys to strings`,
      filePath,
    )
  }

  for (const [key, value] of Object.entries(result)) {
    if (typeof value !== 'string') {
      throw new KanjouLoadError(
        `Invalid locale file "${filePath}": message "${key}" must be a string, received ${typeof value}`,
        filePath,
      )
    }
  }

  return result as Record<string, string>
}

function isDeclarationFile(fileName: string): boolean {
  return fileName.endsWith('.d.ts') || fileName.endsWith('.d.mts') || fileName.endsWith('.d.cts')
}

async function statSymlinkTarget(fullPath: string) {
  try {
    return await fs.stat(fullPath)
  } catch (err) {
    throw new KanjouLoadError(
      `Failed to resolve symlink "${fullPath}": ${err instanceof Error ? err.message : String(err)}`,
      fullPath,
      { cause: err },
    )
  }
}

async function scanLocaleEntries(
  dirPath: string,
  kind: 'locale' | 'namespace',
): Promise<ParsedFile[]> {
  let entries
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true })
  } catch (err: unknown) {
    if (isEnoentError(err)) return []
    throw new KanjouLoadError(
      `Failed to read directory "${dirPath}": ${err instanceof Error ? err.message : String(err)}`,
      dirPath,
      { cause: err },
    )
  }

  const candidateEntries = entries.filter((entry) => {
    if (isDeclarationFile(entry.name)) return false
    const ext = path.extname(entry.name)
    if (!LOCALE_EXTENSIONS.has(ext)) return false
    return entry.isFile() || entry.isSymbolicLink()
  })

  const resolvedEntries = await Promise.all(
    candidateEntries.map(async (entry) => {
      const fullPath = path.join(dirPath, entry.name)
      if (entry.isSymbolicLink()) {
        const stat = await statSymlinkTarget(fullPath)
        if (!stat.isFile()) return null
      }
      return fullPath
    }),
  )

  const files: ParsedFile[] = []
  for (const fullPath of resolvedEntries) {
    if (!fullPath) continue
    const file = parse(fullPath)
    if (kind === 'locale') {
      canonicalizeLocale(file.name, file.relative)
    } else {
      validateNamespaceName(file.name, file.relative)
    }
    files.push(file)
  }

  files.sort((a, b) => compareStrings(a.name, b.name))

  const seen = new Map<string, ParsedFile>()
  for (const file of files) {
    const existing = seen.get(file.name)
    if (existing) {
      throw new KanjouLoadError(
        `Duplicate locale/namespace name "${file.name}": conflicting files "${existing.relative}" and "${file.relative}"`,
        file.relative,
      )
    }
    seen.set(file.name, file)
  }

  return files
}

export async function readLocaleFiles(localesDir: string): Promise<ParsedFile[]> {
  return await scanLocaleEntries(localesDir, 'locale')
}

export async function readNamespaceFiles(
  localesDir: string,
  locale: string,
): Promise<ParsedFile[]> {
  return await scanLocaleEntries(path.join(localesDir, locale), 'namespace')
}

export async function readLocaleWatchFiles(localesDir: string, locale: string): Promise<string[]> {
  const files = await readNamespaceFiles(localesDir, locale)
  return files.map((file) => file.absolute)
}

export async function readLocaleNamespaces(
  localesDir: string,
): Promise<Record<string, ParsedFile[]>> {
  let entries
  try {
    entries = await fs.readdir(localesDir, { withFileTypes: true })
  } catch (err: unknown) {
    if (isEnoentError(err)) return {}
    throw new KanjouLoadError(
      `Failed to read directory "${localesDir}": ${err instanceof Error ? err.message : String(err)}`,
      localesDir,
      { cause: err },
    )
  }

  const resolvedDirs = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map(async (entry) => {
        if (entry.isSymbolicLink()) {
          const stat = await statSymlinkTarget(path.join(localesDir, entry.name))
          if (!stat.isDirectory()) return null
        }
        return entry.name
      }),
  )

  const dirs = resolvedDirs.filter((name): name is string => name !== null).sort(compareStrings)

  const result: Record<string, ParsedFile[]> = Object.create(null)
  const resolved = await Promise.all(
    dirs.map(async (dirName) => {
      const files = await readNamespaceFiles(localesDir, dirName)
      return [dirName, files] as const
    }),
  )

  for (const [dirName, files] of resolved) {
    if (files.length === 0) continue
    const canonical = canonicalizeLocale(dirName, path.join(localesDir, dirName))
    if (Object.hasOwn(result, canonical)) {
      throw new KanjouLoadError(
        `Duplicate locale directory "${canonical}" in "${localesDir}"`,
        path.join(localesDir, dirName),
      )
    }
    result[canonical] = files
  }

  return result
}

export async function readAllLocales(localesDir: string): Promise<LocaleEntries> {
  const [localeFiles, localeNamespaces] = await Promise.all([
    readLocaleFiles(localesDir),
    readLocaleNamespaces(localesDir),
  ])

  const namespaceKeys = Object.keys(localeNamespaces)
  if (localeFiles.length > 0 && namespaceKeys.length > 0) {
    throw new KanjouLoadError(
      `Mixed flat locale files and namespace directories in "${localesDir}": choose one catalog layout per project`,
      localesDir,
    )
  }

  validateReservedLocaleNames(localeFiles, namespaceKeys, localesDir)

  const layout: CatalogLayout = namespaceKeys.length > 0 ? 'namespace' : 'flat'
  const locales = Array.from(
    new Set([...localeFiles.map((file) => file.name), ...namespaceKeys]),
  ).sort(compareStrings)

  return { layout, locales, localeFiles, localeNamespaces }
}

export async function loadMergedLocale(
  localeFile: ParsedFile | undefined,
  namespaceFiles: readonly ParsedFile[],
): Promise<Record<string, string>> {
  const filesToLoad = localeFile ? [localeFile, ...namespaceFiles] : [...namespaceFiles]
  if (filesToLoad.length === 0) return Object.create(null)

  const loaded = await Promise.all(filesToLoad.map((file) => load(file)))
  return Object.assign(Object.create(null), ...loaded)
}

export async function loadMessages(
  config: Config,
): Promise<Record<string, Record<string, string>>> {
  const { locales, localeFiles, localeNamespaces } = await readAllLocales(config.localesDir)
  const fileByLocale = new Map(localeFiles.map((file) => [file.name, file]))
  const messagesByLocale: Record<string, Record<string, string>> = Object.create(null)

  const loaded = await Promise.all(
    locales.map(async (locale) => {
      const messages = await loadMergedLocale(
        fileByLocale.get(locale),
        localeNamespaces[locale] ?? [],
      )
      return [locale, messages] as const
    }),
  )

  for (const [locale, messages] of loaded) {
    messagesByLocale[locale] = messages
  }

  return messagesByLocale
}
