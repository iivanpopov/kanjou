import { createJiti } from 'jiti'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import { createRequire, isBuiltin } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

import type { Config } from './config'

import { KanjouAggregateBuildError, KanjouBuildError, KanjouLoadError } from './errors'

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

export interface LoadedLocaleModule {
  readonly messages: Record<string, string>
  readonly watchFiles: string[]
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
  fsCache: false,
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
const TS_EXTENSION_RE = /\.[cm]?tsx?$/i

export function compareStrings(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function isEnoentError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isNodeModulesPath(filePath: string): boolean {
  const normalized = filePath.replaceAll('\\', '/')
  return normalized.includes('/node_modules/')
}

function isBuiltinSpecifier(specifier: string): boolean {
  return specifier.startsWith('node:') || isBuiltin(specifier)
}

function toEsmNamespace(exportsObj: unknown): unknown {
  if (exportsObj !== null && typeof exportsObj === 'object' && '__esModule' in exportsObj) {
    return exportsObj
  }
  if (exportsObj !== null && typeof exportsObj === 'object' && !Array.isArray(exportsObj)) {
    return { ...(exportsObj as Record<string, unknown>), default: exportsObj }
  }
  return { default: exportsObj }
}

function flattenBuildErrors(err: unknown): KanjouBuildError[] {
  if (err instanceof KanjouAggregateBuildError) {
    return [...err.errors]
  }
  if (err instanceof KanjouBuildError) {
    return [err]
  }
  return [
    new KanjouLoadError(err instanceof Error ? err.message : String(err), '<unknown>', {
      cause: err,
    }),
  ]
}

function throwCollectedErrors(errors: readonly KanjouBuildError[]): never {
  if (errors.length === 1) throw errors[0]
  throw new KanjouAggregateBuildError(errors)
}

export async function resolveWatchTargets(filePath: string): Promise<string[]> {
  const resolved = path.resolve(filePath)
  const targets = new Set<string>([resolved])
  try {
    const real = await fs.realpath(resolved)
    if (!isNodeModulesPath(real)) {
      targets.add(real)
    }
  } catch {
    // Preserve resolved path even if realpath fails here; load/stat reports the error
  }
  return Array.from(targets).sort(compareStrings)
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

function assertNoJitiTransformError(exportsObj: unknown): void {
  if (
    exportsObj !== null &&
    typeof exportsObj === 'object' &&
    '__JITI_ERROR__' in exportsObj &&
    exportsObj.__JITI_ERROR__ !== null &&
    typeof exportsObj.__JITI_ERROR__ === 'object'
  ) {
    const info = exportsObj.__JITI_ERROR__ as {
      filename?: string
      line?: number
      column?: number
      code?: string
      message?: string
    }
    const location =
      info.filename !== undefined ? ` (${info.filename}:${info.line ?? 0}:${info.column ?? 0})` : ''
    throw new Error(
      `${info.code ?? 'TRANSFORM_ERROR'}: ${info.message ?? 'Syntax error'}${location}`,
    )
  }
}

function validateLoadedMessages(mod: unknown, filePath: string): Record<string, string> {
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

export async function loadWithDependencies(file: ParsedFile | string): Promise<LoadedLocaleModule> {
  const entryPath = typeof file === 'string' ? path.resolve(file) : file.absolute
  const visitedAsync = new Map<string, Promise<{ value: unknown }>>()
  const visitedSync = new Map<string, unknown>()
  const deps = new Set<string>()

  const recordWatchPath = (targetPath: string, realPath?: string): void => {
    const abs = path.resolve(targetPath)
    if (!isNodeModulesPath(abs)) {
      deps.add(abs)
    }
    if (realPath && !isNodeModulesPath(realPath)) {
      deps.add(realPath)
    }
  }

  const resolveLocalPath = (resolved: string): string =>
    resolved.startsWith('file://') ? fileURLToPath(resolved) : path.resolve(resolved)

  const resolveParentURL = (opts: unknown, fallbackRealPath: string): string => {
    if (typeof opts === 'string') return opts
    if (isPlainObject(opts) && typeof opts.parentURL === 'string') return opts.parentURL
    return pathToFileURL(fallbackRealPath).href
  }

  const evalLocalSync = (targetPath: string, knownReal?: string): unknown => {
    const real = knownReal ?? path.resolve(targetPath)
    recordWatchPath(targetPath, real)
    if (visitedSync.has(real)) {
      return visitedSync.get(real)
    }

    if (path.extname(real).toLowerCase() === '.json') {
      const parsed: unknown = JSON.parse(readFileSync(real, 'utf-8'))
      visitedSync.set(real, parsed)
      return parsed
    }

    const source = readFileSync(real, 'utf-8')
    const transformed = jiti.transform({
      source,
      filename: real,
      ts: TS_EXTENSION_RE.test(real),
      async: false,
    })

    const mod: { exports: unknown } = { exports: {} }
    visitedSync.set(real, mod.exports)
    const nodeRequire = createRequire(real)

    const localRequire = Object.assign((specifier: string): unknown => {
      if (isBuiltinSpecifier(specifier)) {
        return nodeRequire(specifier)
      }
      const resolved = jiti.resolve(specifier, { paths: [path.dirname(real)] })
      const resolvedPath = resolveLocalPath(resolved)
      if (isNodeModulesPath(resolvedPath)) {
        return nodeRequire(resolvedPath)
      }
      const resolvedReal = nodeRequire.resolve(resolvedPath)
      return evalLocalSync(resolvedPath, resolvedReal)
    }, nodeRequire)

    const localEsmResolve = (specifier: string, opts?: unknown): string =>
      jiti.esmResolve(specifier, { parentURL: resolveParentURL(opts, real) })

    const wrapped = `(function (exports, require, module, __filename, __dirname, jitiImport, jitiESMResolve) { ${transformed}\n});`
    const fn = vm.runInThisContext(wrapped, { filename: real, displayErrors: false }) as (
      exports: unknown,
      require: typeof localRequire,
      module: typeof mod,
      filename: string,
      dirname: string,
      jitiImport: (specifier: string) => never,
      jitiESMResolve: typeof localEsmResolve,
    ) => void

    fn(
      mod.exports,
      localRequire,
      mod,
      real,
      path.dirname(real),
      () => {
        throw new Error(`Async import is not supported in synchronous require of "${real}"`)
      },
      localEsmResolve,
    )

    assertNoJitiTransformError(mod.exports)
    visitedSync.set(real, mod.exports)
    return mod.exports
  }

  const evalLocalAsync = (targetPath: string, knownReal?: string): Promise<{ value: unknown }> => {
    const run = async (): Promise<{ value: unknown }> => {
      const real = knownReal ?? (await fs.realpath(targetPath))
      recordWatchPath(targetPath, real)

      if (path.extname(real).toLowerCase() === '.json') {
        const parsed: unknown = JSON.parse(await fs.readFile(real, 'utf-8'))
        const wrapped = isPlainObject(parsed) ? { ...parsed, default: parsed } : { default: parsed }
        return { value: wrapped }
      }

      const source = await fs.readFile(real, 'utf-8')
      const transformed = jiti.transform({
        source,
        filename: real,
        ts: TS_EXTENSION_RE.test(real),
        async: true,
      })

      const mod: { exports: unknown } = { exports: {} }
      const nodeRequire = createRequire(real)

      const localRequire = Object.assign((specifier: string): unknown => {
        if (isBuiltinSpecifier(specifier)) {
          return nodeRequire(specifier)
        }
        const resolved = jiti.resolve(specifier, { paths: [path.dirname(real)] })
        const resolvedPath = resolveLocalPath(resolved)
        if (isNodeModulesPath(resolvedPath)) {
          return nodeRequire(resolvedPath)
        }
        const resolvedReal = nodeRequire.resolve(resolvedPath)
        return evalLocalSync(resolvedPath, resolvedReal)
      }, nodeRequire)

      const localEsmResolve = (specifier: string, opts?: unknown): string =>
        jiti.esmResolve(specifier, { parentURL: resolveParentURL(opts, real) })

      const localImport = async (specifier: string): Promise<unknown> => {
        if (isBuiltinSpecifier(specifier)) {
          return await jiti.import(specifier, { parentURL: pathToFileURL(real).href })
        }
        const resolved = jiti.esmResolve(specifier, { parentURL: pathToFileURL(real).href })
        const resolvedPath = resolveLocalPath(resolved)
        if (isNodeModulesPath(resolvedPath)) {
          return await jiti.import(specifier, { parentURL: pathToFileURL(real).href })
        }
        const resolvedReal = await fs.realpath(resolvedPath)
        recordWatchPath(resolvedPath, resolvedReal)
        const existing = visitedAsync.get(resolvedReal)
        const loaded = existing ? await existing : await evalLocalAsync(resolvedPath, resolvedReal)
        return toEsmNamespace(loaded.value)
      }

      const wrapped = `(async function (exports, require, module, __filename, __dirname, jitiImport, jitiESMResolve) { ${transformed}\n});`
      const fn = vm.runInThisContext(wrapped, { filename: real, displayErrors: false }) as (
        exports: unknown,
        require: typeof localRequire,
        module: typeof mod,
        filename: string,
        dirname: string,
        jitiImport: typeof localImport,
        jitiESMResolve: typeof localEsmResolve,
      ) => Promise<void>

      await fn(
        mod.exports,
        localRequire,
        mod,
        real,
        path.dirname(real),
        localImport,
        localEsmResolve,
      )

      assertNoJitiTransformError(mod.exports)
      return { value: mod.exports }
    }

    const cacheKey = knownReal ?? path.resolve(targetPath)
    const cached = visitedAsync.get(cacheKey)
    if (cached) return cached

    const promise = run()
    visitedAsync.set(cacheKey, promise)
    return promise
  }

  let modBox: { value: unknown }
  try {
    const entryReal = await fs.realpath(entryPath)
    recordWatchPath(entryPath, entryReal)
    modBox = await evalLocalAsync(entryPath, entryReal)
  } catch (err) {
    if (err instanceof KanjouLoadError) throw err
    throw new KanjouLoadError(
      `Failed to load locale file "${entryPath}": ${err instanceof Error ? err.message : String(err)}`,
      entryPath,
      { cause: err },
    )
  }

  const messages = validateLoadedMessages(modBox.value, entryPath)
  return {
    messages,
    watchFiles: Array.from(deps).sort(compareStrings),
  }
}

export async function load(file: ParsedFile | string): Promise<Record<string, string>> {
  const loaded = await loadWithDependencies(file)
  return loaded.messages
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
  options?: { allowMissing?: boolean },
): Promise<ParsedFile[]> {
  let entries
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true })
  } catch (err: unknown) {
    if (options?.allowMissing && isEnoentError(err)) return []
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

  const errors: KanjouBuildError[] = []

  const settled = await Promise.allSettled(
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
  for (const outcome of settled) {
    if (outcome.status === 'rejected') {
      errors.push(...flattenBuildErrors(outcome.reason))
      continue
    }
    const fullPath = outcome.value
    if (!fullPath) continue
    const file = parse(fullPath)
    try {
      if (kind === 'locale') {
        canonicalizeLocale(file.name, file.relative)
      } else {
        validateNamespaceName(file.name, file.relative)
      }
      files.push(file)
    } catch (err) {
      errors.push(...flattenBuildErrors(err))
    }
  }

  files.sort((a, b) => compareStrings(a.name, b.name))

  const seen = new Map<string, ParsedFile>()
  for (const file of files) {
    const existing = seen.get(file.name)
    if (existing) {
      errors.push(
        new KanjouLoadError(
          `Duplicate locale/namespace name "${file.name}": conflicting files "${existing.relative}" and "${file.relative}"`,
          file.relative,
        ),
      )
      continue
    }
    seen.set(file.name, file)
  }

  if (errors.length > 0) {
    throwCollectedErrors(errors)
  }

  return files
}

export async function readLocaleFiles(localesDir: string): Promise<ParsedFile[]> {
  return await scanLocaleEntries(localesDir, 'locale', { allowMissing: false })
}

export async function readNamespaceFiles(
  localesDir: string,
  locale: string,
): Promise<ParsedFile[]> {
  return await scanLocaleEntries(path.join(localesDir, locale), 'namespace', {
    allowMissing: true,
  })
}

export async function readLocaleWatchFiles(localesDir: string, locale: string): Promise<string[]> {
  const files = await readNamespaceFiles(localesDir, locale)
  const watchTargets = await Promise.all(files.map((file) => resolveWatchTargets(file.absolute)))
  return Array.from(new Set(watchTargets.flat())).sort(compareStrings)
}

export async function readLocaleNamespaces(
  localesDir: string,
): Promise<Record<string, ParsedFile[]>> {
  let entries
  try {
    entries = await fs.readdir(localesDir, { withFileTypes: true })
  } catch (err: unknown) {
    throw new KanjouLoadError(
      `Failed to read directory "${localesDir}": ${err instanceof Error ? err.message : String(err)}`,
      localesDir,
      { cause: err },
    )
  }

  const errors: KanjouBuildError[] = []

  const dirCandidates = entries.filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
  const settledDirs = await Promise.allSettled(
    dirCandidates.map(async (entry) => {
      if (entry.isSymbolicLink()) {
        const stat = await statSymlinkTarget(path.join(localesDir, entry.name))
        if (!stat.isDirectory()) return null
      }
      return entry.name
    }),
  )

  const dirs: string[] = []
  for (const outcome of settledDirs) {
    if (outcome.status === 'rejected') {
      errors.push(...flattenBuildErrors(outcome.reason))
    } else if (outcome.value !== null) {
      dirs.push(outcome.value)
    }
  }
  dirs.sort(compareStrings)

  const result: Record<string, ParsedFile[]> = Object.create(null)
  const settledFiles = await Promise.allSettled(
    dirs.map(async (dirName) => {
      const files = await scanLocaleEntries(path.join(localesDir, dirName), 'namespace', {
        allowMissing: false,
      })
      return [dirName, files] as const
    }),
  )

  for (const outcome of settledFiles) {
    if (outcome.status === 'rejected') {
      errors.push(...flattenBuildErrors(outcome.reason))
      continue
    }
    const [dirName, files] = outcome.value
    let canonical: string
    try {
      canonical = canonicalizeLocale(dirName, path.join(localesDir, dirName))
    } catch (err) {
      errors.push(...flattenBuildErrors(err))
      continue
    }
    if (Object.hasOwn(result, canonical)) {
      errors.push(
        new KanjouLoadError(
          `Duplicate locale directory "${canonical}" in "${localesDir}"`,
          path.join(localesDir, dirName),
        ),
      )
      continue
    }
    result[canonical] = files
  }

  if (errors.length > 0) {
    throwCollectedErrors(errors)
  }

  return result
}

export async function readAllLocales(localesDir: string): Promise<LocaleEntries> {
  let rootStat
  try {
    rootStat = await fs.stat(localesDir)
  } catch (err: unknown) {
    throw new KanjouLoadError(
      `Failed to read locales directory "${localesDir}": ${err instanceof Error ? err.message : String(err)}`,
      localesDir,
      { cause: err },
    )
  }

  if (!rootStat.isDirectory()) {
    throw new KanjouLoadError(`Locales path "${localesDir}" is not a directory`, localesDir)
  }

  const [filesOutcome, namespacesOutcome] = await Promise.allSettled([
    readLocaleFiles(localesDir),
    readLocaleNamespaces(localesDir),
  ])

  const rawErrors: KanjouBuildError[] = []
  if (filesOutcome.status === 'rejected') {
    rawErrors.push(...flattenBuildErrors(filesOutcome.reason))
  }
  if (namespacesOutcome.status === 'rejected') {
    rawErrors.push(...flattenBuildErrors(namespacesOutcome.reason))
  }
  if (rawErrors.length > 0) {
    const seen = new Set<string>()
    const errors: KanjouBuildError[] = []
    for (const err of rawErrors) {
      const key = `${err.name}:${err instanceof KanjouLoadError ? err.path : ''}:${err.message}`
      if (!seen.has(key)) {
        seen.add(key)
        errors.push(err)
      }
    }
    throwCollectedErrors(errors)
  }

  const localeFiles = (filesOutcome as PromiseFulfilledResult<ParsedFile[]>).value
  const localeNamespaces = (
    namespacesOutcome as PromiseFulfilledResult<Record<string, ParsedFile[]>>
  ).value

  const namespaceKeys = Object.keys(localeNamespaces)
  if (localeFiles.length > 0 && namespaceKeys.length > 0) {
    throw new KanjouLoadError(
      `Mixed flat locale files and namespace directories in "${localesDir}": choose one catalog layout per project`,
      localesDir,
    )
  }

  const totalNamespaceFiles = Object.values(localeNamespaces).reduce(
    (sum, files) => sum + files.length,
    0,
  )
  if (localeFiles.length === 0 && totalNamespaceFiles === 0) {
    throw new KanjouLoadError(`No locale files found in "${localesDir}"`, localesDir)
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

  const settled = await Promise.allSettled(filesToLoad.map((file) => load(file)))
  const errors: KanjouBuildError[] = []
  const loaded: Record<string, string>[] = []
  for (const outcome of settled) {
    if (outcome.status === 'rejected') {
      errors.push(...flattenBuildErrors(outcome.reason))
    } else {
      loaded.push(outcome.value)
    }
  }
  if (errors.length > 0) {
    throwCollectedErrors(errors)
  }
  return Object.assign(Object.create(null), ...loaded)
}

export async function loadMessages(
  config: Config,
): Promise<Record<string, Record<string, string>>> {
  const { locales, localeFiles, localeNamespaces } = await readAllLocales(config.localesDir)
  const fileByLocale = new Map(localeFiles.map((file) => [file.name, file]))
  const messagesByLocale: Record<string, Record<string, string>> = Object.create(null)

  const settled = await Promise.allSettled(
    locales.map(async (locale) => {
      const messages = await loadMergedLocale(
        fileByLocale.get(locale),
        localeNamespaces[locale] ?? [],
      )
      return [locale, messages] as const
    }),
  )

  const errors: KanjouBuildError[] = []
  for (const outcome of settled) {
    if (outcome.status === 'rejected') {
      errors.push(...flattenBuildErrors(outcome.reason))
    } else {
      const [locale, messages] = outcome.value
      messagesByLocale[locale] = messages
    }
  }
  if (errors.length > 0) {
    throwCollectedErrors(errors)
  }

  return messagesByLocale
}
