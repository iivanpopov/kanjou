import type { Config, ConfigInput } from '@kanjou/generator'
import type { FSWatcher } from 'node:fs'
import type { UnpluginBuildContext, UnpluginFactory, UnpluginInstance } from 'unplugin'

import {
  CONFIG_FILENAME,
  Generator,
  getConfig,
  LOCALE_EXTENSIONS,
  NAMESPACE_RE,
  readAllLocales,
  readLocaleFiles,
  readLocaleNamespaces,
  readLocaleWatchFiles,
} from '@kanjou/generator'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createUnplugin } from 'unplugin'

import { KanjouPluginError } from './errors'

export { KanjouBuildError } from '@kanjou/generator'
export { KanjouPluginError } from './errors'
export type { KanjouPluginErrorOptions } from './errors'

const VIRTUAL_PREFIX = 'virtual:kanjou/'
const RESOLVED_PREFIX = '\0' + VIRTUAL_PREFIX
const LOCALES_VIRTUAL_ID = `${RESOLVED_PREFIX}locales`
const NAMESPACE_ROUTE_PREFIX = `${RESOLVED_PREFIX}namespace/`
const INTERNAL_ROUTE_PREFIX = `${VIRTUAL_PREFIX}__internal/`
const INTERNAL_LOCALE_PREFIX = `${RESOLVED_PREFIX}__internal/locale/`
const INTERNAL_NAMESPACE_PREFIX = `${RESOLVED_PREFIX}__internal/namespace/`

interface ViteModuleGraphLike<TNode = object> {
  getModuleById(id: string): TNode | undefined
  getModulesByFile?(file: string): Set<TNode> | undefined
  invalidateModule(mod: TNode): void
}

interface ViteHotChannelLike {
  send(payload: { type: string; path?: string }): void
}

interface ViteWatcherLike {
  add(paths: string | readonly string[]): void
  unwatch?(paths: string | readonly string[]): void
}

interface ViteDevServerLike {
  environments?: Record<string, { moduleGraph: ViteModuleGraphLike }> | undefined
  moduleGraph?: ViteModuleGraphLike | undefined
  watcher?: ViteWatcherLike | undefined
  config?: { logger?: { error(msg: string): void } | undefined } | undefined
  httpServer?: { once(event: string, listener: () => void): void } | undefined
}

interface ViteOutputOptionsLike {
  dir?: string | undefined
}

interface ViteResolvedConfigLike {
  root?: string | undefined
  command?: 'build' | 'serve' | undefined
  build?:
    | {
        outDir?: string | undefined
        watch?: unknown
        rolldownOptions?:
          | { output?: ViteOutputOptionsLike | readonly ViteOutputOptionsLike[] | undefined }
          | undefined
        rollupOptions?:
          | { output?: ViteOutputOptionsLike | readonly ViteOutputOptionsLike[] | undefined }
          | undefined
      }
    | undefined
}

interface PluginBuildMetaLike {
  watchMode?: boolean | undefined
}

interface VirtualModuleWithDirs {
  watchDirs?: readonly string[] | undefined
}

interface GeneratorWithBaseWatchFiles {
  getBaseWatchFiles?: (() => Promise<readonly string[]>) | undefined
}

function toRealPath(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  try {
    return realpathSync(resolved)
  } catch {
    return resolved
  }
}

function toCanonicalPath(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  const tail: string[] = []
  let current = resolved
  while (!existsSync(current)) {
    const parent = path.dirname(current)
    if (parent === current || parent.length >= current.length) {
      return resolved
    }
    tail.push(path.basename(current))
    current = parent
  }
  let base: string
  try {
    base = realpathSync(current)
  } catch {
    base = current
  }
  return tail.length > 0 ? path.join(base, ...tail.toReversed()) : base
}

function isInsideDir(parentDir: string, filePath: string): boolean {
  const rel = path.relative(parentDir, filePath)
  if (rel === '') return true
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) return false
  return !path.isAbsolute(rel)
}

function stripVirtualQuery(target: string): string {
  const q = target.indexOf('?')
  return q === -1 ? target : target.slice(0, q)
}

function isDeclarationFile(fileName: string): boolean {
  return fileName.endsWith('.d.ts') || fileName.endsWith('.d.mts') || fileName.endsWith('.d.cts')
}

function isLocaleSourceFile(fileName: string): boolean {
  return !isDeclarationFile(fileName) && LOCALE_EXTENSIONS.has(path.extname(fileName))
}

function extractLocaleFromRelative(relPath: string): string {
  const normalized = relPath.replaceAll('\\', '/')
  const slashIndex = normalized.indexOf('/')
  if (slashIndex !== -1) {
    return normalized.slice(0, slashIndex).normalize('NFC')
  }
  return path.parse(relPath).name.normalize('NFC')
}

function extractNamespaceFromRelative(relPath: string): string | undefined {
  const normalized = relPath.replaceAll('\\', '/')
  const slashIndex = normalized.indexOf('/')
  if (slashIndex === -1) return undefined
  return path.parse(normalized.slice(slashIndex + 1)).name.normalize('NFC')
}

function invalidateGraphModules<TNode>(
  graph: ViteModuleGraphLike<TNode>,
  virtualIds: readonly string[],
): void {
  for (const vid of virtualIds) {
    const mod = graph.getModuleById(vid)
    if (mod !== undefined) {
      graph.invalidateModule(mod)
    }
  }
}

function collectOutputDirs(
  output: ViteOutputOptionsLike | readonly ViteOutputOptionsLike[] | undefined,
  resolvedRoot: string,
  target: Set<string>,
): void {
  if (!output) return
  const entries = Array.isArray(output) ? output : [output]
  for (const entry of entries) {
    if (typeof entry?.dir === 'string' && entry.dir.length > 0) {
      target.add(path.resolve(resolvedRoot, entry.dir))
    }
  }
}

function collectViteBuildOutDirs(
  resolvedConfig: ViteResolvedConfigLike,
  resolvedRoot: string,
): string[] {
  const dirs = new Set<string>()
  const buildOutDir = resolvedConfig.build?.outDir ?? 'dist'
  dirs.add(path.resolve(resolvedRoot, buildOutDir))
  collectOutputDirs(resolvedConfig.build?.rolldownOptions?.output, resolvedRoot, dirs)
  collectOutputDirs(resolvedConfig.build?.rollupOptions?.output, resolvedRoot, dirs)
  return [...dirs]
}

function withPluginErrorMeta(err: unknown, id?: string): Error & { id?: string; plugin?: string } {
  const errorObj = err instanceof Error ? err : new Error(String(err))
  return Object.assign(errorObj, {
    plugin: 'kanjou',
    ...(id ? { id } : {}),
  })
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function buildInvalidVirtualModuleError(
  target: string,
  localesDir: string,
  importer: string | undefined,
): Promise<KanjouPluginError & { id?: string; plugin?: string }> {
  const specifier = `${VIRTUAL_PREFIX}${target}`
  const importerSuffix = importer ? ` (imported from "${importer}")` : ''

  if (target === 'functions' || target.startsWith('fn/')) {
    return withPluginErrorMeta(
      new KanjouPluginError(
        `Virtual module "${specifier}" was removed in favour of AOT-compiled built-in functions${importerSuffix}.`,
        { virtualId: specifier, searchPaths: [localesDir] },
      ),
      importer,
    )
  }

  if (target === 'namespaces') {
    return withPluginErrorMeta(
      new KanjouPluginError(
        `Virtual module "${specifier}" was removed in favour of per-namespace "virtual:kanjou/namespace/<name>" routes${importerSuffix}.`,
        { virtualId: specifier, searchPaths: [localesDir] },
      ),
      importer,
    )
  }

  let layoutInfo: Awaited<ReturnType<typeof readAllLocales>> | undefined
  try {
    layoutInfo = await readAllLocales(localesDir)
  } catch {
    layoutInfo = undefined
  }

  if (target.startsWith('namespace/')) {
    const nsName = target.slice('namespace/'.length)
    if (!NAMESPACE_RE.test(nsName)) {
      return withPluginErrorMeta(
        new KanjouPluginError(
          `Invalid virtual module "${specifier}": namespace "${nsName}" must match ${NAMESPACE_RE.source}${importerSuffix}.`,
          { virtualId: specifier, searchPaths: [localesDir] },
        ),
        importer,
      )
    }
    if (layoutInfo && layoutInfo.layout !== 'namespace') {
      return withPluginErrorMeta(
        new KanjouPluginError(
          `Invalid virtual module "${specifier}": project uses "flat" layout in "${localesDir}", so namespace routes are unavailable${importerSuffix}.`,
          { virtualId: specifier, searchPaths: [localesDir] },
        ),
        importer,
      )
    }
    return withPluginErrorMeta(
      new KanjouPluginError(
        `Virtual module "${specifier}" not found: namespace "${nsName}" does not exist in "${localesDir}"${importerSuffix}.`,
        { virtualId: specifier, searchPaths: [localesDir] },
      ),
      importer,
    )
  }

  if (target === 'locales') {
    if (layoutInfo?.layout === 'namespace') {
      return withPluginErrorMeta(
        new KanjouPluginError(
          `Invalid virtual module "${specifier}": project uses "namespace" layout in "${localesDir}"; import "virtual:kanjou/namespace/<name>" instead${importerSuffix}.`,
          { virtualId: specifier, searchPaths: [localesDir] },
        ),
        importer,
      )
    }
    return withPluginErrorMeta(
      new KanjouPluginError(
        `Virtual module "${specifier}" not found in "${localesDir}"${importerSuffix}.`,
        { virtualId: specifier, searchPaths: [localesDir] },
      ),
      importer,
    )
  }

  return withPluginErrorMeta(
    new KanjouPluginError(
      `Invalid virtual module "${specifier}": unsupported route (expected "virtual:kanjou/locales" or "virtual:kanjou/namespace/<name>" in "${localesDir}")${importerSuffix}.`,
      { virtualId: specifier, searchPaths: [localesDir] },
    ),
    importer,
  )
}

function collectCandidatePathsForTarget(
  target: string,
  localesDir: string,
  knownFiles: ReadonlySet<string>,
): string[] {
  const candidates = new Set<string>()
  const addExisting = (candidatePath: string): void => {
    if (existsSync(candidatePath)) {
      candidates.add(path.resolve(candidatePath))
      candidates.add(toRealPath(candidatePath))
    }
  }

  if (target.startsWith('__internal/locale/')) {
    const locale = target.slice('__internal/locale/'.length)
    for (const ext of LOCALE_EXTENSIONS) {
      addExisting(path.join(localesDir, `${locale}${ext}`))
    }
  } else if (target.startsWith('__internal/namespace/')) {
    const rest = target.slice('__internal/namespace/'.length)
    const slash = rest.indexOf('/')
    if (slash !== -1) {
      const locale = rest.slice(0, slash)
      const ns = rest.slice(slash + 1)
      for (const ext of LOCALE_EXTENSIONS) {
        addExisting(path.join(localesDir, locale, `${ns}${ext}`))
      }
    }
  } else if (target === 'locales') {
    for (const file of knownFiles) {
      candidates.add(file)
    }
  } else if (target.startsWith('namespace/')) {
    const ns = target.slice('namespace/'.length)
    for (const file of knownFiles) {
      if (extractNamespaceFromRelative(path.relative(localesDir, file)) === ns) {
        candidates.add(file)
      }
    }
  }

  return [...candidates]
}

export const kanjouPluginFactory: UnpluginFactory<ConfigInput | undefined, false> = (options) => {
  let rootDir = process.cwd()
  let configFilePath = path.resolve(rootDir, CONFIG_FILENAME)
  let config: Config | undefined
  let generator: Generator | undefined
  let realLocalesDir = ''

  let viteCommand: 'build' | 'serve' | undefined
  let viteIsBuildWatch = false
  let viteBuildOutDirs: string[] = []
  let lastConfigError: unknown
  let lastDtsError: unknown

  const virtualDeps = new Map<string, Set<string>>()
  const virtualImporters = new Map<string, string>()
  const failedVirtualIds = new Set<string>()
  let knownLocaleFiles = new Set<string>()
  let baseWatchFiles = new Set<string>()
  const recentStructuralFiles = new Set<string>()
  let viteServer: ViteDevServerLike | undefined

  let watchedExternalLocalesDir: string | undefined
  let watchedExternalLocalesLink: string | undefined
  const watchedExternalFiles = new Set<string>()

  const buildWatchFsWatchers = new Map<string, FSWatcher>()
  let buildWatchSentinelDir: string | undefined
  let buildWatchSentinelFile: string | undefined
  let buildWatchDebounce: ReturnType<typeof setTimeout> | undefined
  let buildWatchCounter = 0

  function isDevMode(): boolean {
    return viteServer !== undefined || viteCommand === 'serve'
  }

  function logDevError(err: unknown): void {
    viteServer?.config?.logger?.error(`[kanjou] ${formatErrorMessage(err)}`)
  }

  function validateDtsOutDir(nextConfig: Config): void {
    if (nextConfig.dts === false || viteBuildOutDirs.length === 0) return
    const canonicalDts = toCanonicalPath(nextConfig.dts.outDir)
    const resolvedDts = path.resolve(nextConfig.dts.outDir)
    for (const outDir of viteBuildOutDirs) {
      const canonicalOut = toCanonicalPath(outDir)
      const resolvedOut = path.resolve(outDir)
      if (isInsideDir(canonicalOut, canonicalDts) || isInsideDir(resolvedOut, resolvedDts)) {
        throw new KanjouPluginError(
          `Invalid dts.outDir "${nextConfig.dts.outDir}": cannot be inside or equal to Vite build.outDir "${outDir}".`,
        )
      }
    }
  }

  function collectActiveFiles(): Set<string> {
    const active = new Set<string>(knownLocaleFiles)
    for (const file of baseWatchFiles) {
      active.add(file)
    }
    for (const deps of virtualDeps.values()) {
      for (const file of deps) {
        active.add(file)
      }
    }
    return active
  }

  function hasAnyFileInsideDir(files: ReadonlySet<string>, dirPath: string): boolean {
    for (const file of files) {
      if (isInsideDir(dirPath, file)) return true
    }
    return false
  }

  function syncExternalWatchers(): void {
    if (!viteServer?.watcher) return
    const realRoot = toRealPath(rootDir)
    const activeFiles = collectActiveFiles()

    const nextExternalDir =
      realLocalesDir &&
      config &&
      (!isInsideDir(realRoot, realLocalesDir) || realLocalesDir !== path.resolve(config.localesDir))
        ? realLocalesDir
        : undefined

    if (watchedExternalLocalesDir !== undefined && watchedExternalLocalesDir !== nextExternalDir) {
      const canUnwatchOldDir =
        !isInsideDir(realRoot, watchedExternalLocalesDir) &&
        !isInsideDir(watchedExternalLocalesDir, realRoot) &&
        !hasAnyFileInsideDir(activeFiles, watchedExternalLocalesDir)
      if (canUnwatchOldDir) {
        viteServer.watcher.unwatch?.(watchedExternalLocalesDir)
      }
    }

    if (nextExternalDir !== undefined && nextExternalDir !== watchedExternalLocalesDir) {
      viteServer.watcher.add(nextExternalDir)
    }
    watchedExternalLocalesDir = nextExternalDir

    const resolvedLocalesLink = config ? path.resolve(config.localesDir) : undefined
    const nextExternalLink =
      resolvedLocalesLink &&
      resolvedLocalesLink !== realLocalesDir &&
      !isInsideDir(realRoot, resolvedLocalesLink)
        ? resolvedLocalesLink
        : undefined
    if (
      watchedExternalLocalesLink !== undefined &&
      watchedExternalLocalesLink !== nextExternalLink
    ) {
      if (
        !isInsideDir(realRoot, watchedExternalLocalesLink) &&
        !isInsideDir(watchedExternalLocalesLink, realRoot)
      ) {
        viteServer.watcher.unwatch?.(watchedExternalLocalesLink)
      }
    }
    if (nextExternalLink !== undefined && nextExternalLink !== watchedExternalLocalesLink) {
      viteServer.watcher.add(nextExternalLink)
    }
    watchedExternalLocalesLink = nextExternalLink

    for (const prevFile of watchedExternalFiles) {
      if (!activeFiles.has(prevFile) || isInsideDir(realRoot, prevFile)) {
        if (!isInsideDir(realRoot, prevFile)) {
          viteServer.watcher.unwatch?.(prevFile)
        }
        watchedExternalFiles.delete(prevFile)
      }
    }

    for (const file of activeFiles) {
      if (
        !isInsideDir(realRoot, file) &&
        (!realLocalesDir || !isInsideDir(realLocalesDir, file)) &&
        !watchedExternalFiles.has(file)
      ) {
        viteServer.watcher.add(file)
        watchedExternalFiles.add(file)
      }
    }
  }

  function addWatchedFile(ctx: UnpluginBuildContext, filePath: string): void {
    ctx.addWatchFile(filePath)
    if (viteServer?.watcher) {
      const realRoot = toRealPath(rootDir)
      if (!isInsideDir(realRoot, filePath)) {
        watchedExternalFiles.add(filePath)
      }
    }
  }

  function cleanupBuildWatchers(): void {
    if (buildWatchDebounce !== undefined) {
      clearTimeout(buildWatchDebounce)
      buildWatchDebounce = undefined
    }
    for (const fsWatcher of buildWatchFsWatchers.values()) {
      fsWatcher.close()
    }
    buildWatchFsWatchers.clear()
    if (buildWatchSentinelDir !== undefined) {
      try {
        rmSync(buildWatchSentinelDir, { recursive: true, force: true })
      } catch {
        // Ignore cleanup failure for temp watch directory
      }
      buildWatchSentinelDir = undefined
      buildWatchSentinelFile = undefined
    }
  }

  function cleanupDevWatchers(): void {
    if (viteServer?.watcher) {
      const realRoot = toRealPath(rootDir)
      if (
        watchedExternalLocalesDir !== undefined &&
        !isInsideDir(realRoot, watchedExternalLocalesDir) &&
        !isInsideDir(watchedExternalLocalesDir, realRoot)
      ) {
        viteServer.watcher.unwatch?.(watchedExternalLocalesDir)
      }
      if (
        watchedExternalLocalesLink !== undefined &&
        !isInsideDir(realRoot, watchedExternalLocalesLink) &&
        !isInsideDir(watchedExternalLocalesLink, realRoot)
      ) {
        viteServer.watcher.unwatch?.(watchedExternalLocalesLink)
      }
      for (const file of watchedExternalFiles) {
        if (!isInsideDir(realRoot, file)) {
          viteServer.watcher.unwatch?.(file)
        }
      }
    }
    watchedExternalLocalesDir = undefined
    watchedExternalLocalesLink = undefined
    watchedExternalFiles.clear()
  }

  function collectWatchTargetDirs(): string[] {
    if (!realLocalesDir || !existsSync(realLocalesDir)) return []
    const dirs = new Set<string>([realLocalesDir])
    try {
      const entries = readdirSync(realLocalesDir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink()) {
          const full = path.join(realLocalesDir, entry.name)
          const real = toRealPath(full)
          try {
            if (statSync(full).isDirectory()) {
              dirs.add(real)
            }
          } catch {
            // Ignore broken symlinks
          }
        }
      }
    } catch {
      // Ignore directory scan failure
    }
    return [...dirs]
  }

  function scheduleBuildWatchTrigger(): void {
    if (!buildWatchSentinelFile) return
    if (buildWatchDebounce !== undefined) {
      clearTimeout(buildWatchDebounce)
    }
    buildWatchDebounce = setTimeout(() => {
      buildWatchDebounce = undefined
      if (!buildWatchSentinelFile) return
      try {
        writeFileSync(buildWatchSentinelFile, String(++buildWatchCounter), 'utf-8')
      } catch {
        // Ignore write failure if watcher is closing
      }
    }, 30)
  }

  function ensureBuildWatchSentinel(ctx: UnpluginBuildContext): void {
    const meta = (ctx as { meta?: PluginBuildMetaLike }).meta
    const isWatchMode = Boolean(meta?.watchMode) || (viteCommand === 'build' && viteIsBuildWatch)
    if (!isWatchMode || viteServer !== undefined) return

    if (!buildWatchSentinelFile) {
      buildWatchSentinelDir = mkdtempSync(path.join(os.tmpdir(), 'kanjou-vite-watch-'))
      buildWatchSentinelFile = path.join(buildWatchSentinelDir, 'trigger')
      writeFileSync(buildWatchSentinelFile, '0', 'utf-8')
    }
    ctx.addWatchFile(buildWatchSentinelFile)

    const desiredDirs = new Set(collectWatchTargetDirs())
    for (const [watchedDir, fsWatcher] of buildWatchFsWatchers) {
      if (!desiredDirs.has(watchedDir)) {
        fsWatcher.close()
        buildWatchFsWatchers.delete(watchedDir)
      }
    }

    for (const dir of desiredDirs) {
      if (buildWatchFsWatchers.has(dir)) continue
      try {
        const fsWatcher = watch(dir, { recursive: true }, (_eventType, filename) => {
          if (filename) {
            if (isDeclarationFile(filename)) return
            const abs = path.resolve(dir, filename)
            const realAbs = toRealPath(abs)
            if (config && config.dts !== false) {
              const realDtsOut = toRealPath(config.dts.outDir)
              if (realDtsOut !== realLocalesDir && isInsideDir(realDtsOut, realAbs)) return
            }
            const ext = path.extname(filename)
            if (ext !== '' && !LOCALE_EXTENSIONS.has(ext)) return
          }
          scheduleBuildWatchTrigger()
        })
        buildWatchFsWatchers.set(dir, fsWatcher)
      } catch {
        // Ignore watch errors on transient directories
      }
    }
  }

  function reloadConfig(nextRootDir: string): void {
    const nextRoot = path.resolve(nextRootDir)
    rootDir = nextRoot
    configFilePath = path.resolve(nextRoot, CONFIG_FILENAME)
    try {
      const nextConfig = getConfig(options, nextRoot)
      validateDtsOutDir(nextConfig)
      const nextGenerator = new Generator(nextConfig)
      const nextRealLocalesDir = toRealPath(nextConfig.localesDir)
      const localesDirChanged = realLocalesDir !== '' && nextRealLocalesDir !== realLocalesDir

      config = nextConfig
      generator = nextGenerator
      realLocalesDir = nextRealLocalesDir
      lastConfigError = undefined

      if (localesDirChanged) {
        knownLocaleFiles = new Set<string>()
        baseWatchFiles = new Set<string>()
        recentStructuralFiles.clear()
        for (const vid of virtualDeps.keys()) {
          virtualDeps.set(vid, new Set<string>())
        }
        lastDtsError = undefined
      }

      syncExternalWatchers()
    } catch (err) {
      lastConfigError = err
      throw err
    }
  }

  function ensureInitialized(): { config: Config; generator: Generator } {
    if (!config || !generator) {
      reloadConfig(rootDir)
    }
    if (!config || !generator) {
      throw new KanjouPluginError('Failed to initialize Kanjou plugin configuration.')
    }
    return { config, generator }
  }

  async function syncKnownFiles(): Promise<void> {
    const { config: currentConfig, generator: currentGenerator } = ensureInitialized()
    try {
      const { localeFiles, localeNamespaces } = await readAllLocales(currentConfig.localesDir)
      const next = new Set<string>()
      for (const file of localeFiles) {
        next.add(path.resolve(file.absolute))
        next.add(toRealPath(file.absolute))
      }
      for (const files of Object.values(localeNamespaces)) {
        for (const file of files) {
          next.add(path.resolve(file.absolute))
          next.add(toRealPath(file.absolute))
        }
      }
      knownLocaleFiles = next
    } catch {
      // Preserve previous knownLocaleFiles if scanning locales fails
    }

    try {
      const baseWatch = new Set<string>()
      const baseGen = currentGenerator as Generator & GeneratorWithBaseWatchFiles
      if (typeof baseGen.getBaseWatchFiles === 'function') {
        const files = await baseGen.getBaseWatchFiles()
        for (const file of files) {
          baseWatch.add(path.resolve(file))
          baseWatch.add(toRealPath(file))
        }
      } else {
        const nsFiles = await readLocaleWatchFiles(
          currentConfig.localesDir,
          currentConfig.baseLocale,
        )
        for (const file of nsFiles) {
          baseWatch.add(path.resolve(file))
          baseWatch.add(toRealPath(file))
        }
      }
      baseWatchFiles = baseWatch
    } catch {
      // Preserve previous baseWatchFiles if scanning fails
    }
  }

  function hasTrackedDep(resolvedPath: string, realPath: string): boolean {
    for (const deps of virtualDeps.values()) {
      if (deps.has(resolvedPath) || deps.has(realPath)) return true
    }
    return false
  }

  function isBaseLocaleVirtualId(vid: string, baseLocale: string): boolean {
    const baseVid = stripVirtualQuery(vid)
    if (baseVid === `${INTERNAL_LOCALE_PREFIX}${baseLocale}`) return true
    if (baseVid.startsWith(`${INTERNAL_NAMESPACE_PREFIX}${baseLocale}/`)) return true
    return false
  }

  function collectAffectedVirtualIds(
    changedResolvedPath: string,
    changedRealPath: string,
    isConfig: boolean,
    isStructural: boolean,
  ): string[] {
    if (isConfig) return [...virtualDeps.keys()]

    const rel = isInsideDir(realLocalesDir, changedRealPath)
      ? path.relative(realLocalesDir, changedRealPath)
      : undefined
    const changedLocale = rel !== undefined ? extractLocaleFromRelative(rel) : undefined
    const changedNamespace = rel !== undefined ? extractNamespaceFromRelative(rel) : undefined

    const changedInternalLocaleVid =
      changedLocale !== undefined && changedNamespace === undefined
        ? `${INTERNAL_LOCALE_PREFIX}${changedLocale}`
        : undefined
    const changedInternalNsVid =
      changedLocale !== undefined && changedNamespace !== undefined
        ? `${INTERNAL_NAMESPACE_PREFIX}${changedLocale}/${changedNamespace}`
        : undefined
    const changedNamespaceRouteVid =
      changedNamespace !== undefined ? `${NAMESPACE_ROUTE_PREFIX}${changedNamespace}` : undefined

    const affected: string[] = []
    for (const [vid, deps] of virtualDeps) {
      const baseVid = stripVirtualQuery(vid)
      if (
        deps.has(changedRealPath) ||
        deps.has(changedResolvedPath) ||
        (isStructural &&
          (baseVid === LOCALES_VIRTUAL_ID ||
            (changedNamespaceRouteVid !== undefined && baseVid === changedNamespaceRouteVid))) ||
        (changedInternalLocaleVid !== undefined && baseVid === changedInternalLocaleVid) ||
        (changedInternalNsVid !== undefined && baseVid === changedInternalNsVid)
      ) {
        affected.push(vid)
      }
    }
    return affected
  }

  function collectAggregateVirtualIds(): string[] {
    const result: string[] = []
    for (const vid of virtualDeps.keys()) {
      const baseVid = stripVirtualQuery(vid)
      if (baseVid === LOCALES_VIRTUAL_ID || baseVid.startsWith(NAMESPACE_ROUTE_PREFIX)) {
        result.push(vid)
      }
    }
    return result
  }

  function invalidateViteModules(virtualIds: readonly string[]): void {
    if (!viteServer || virtualIds.length === 0) return

    if (viteServer.environments) {
      for (const env of Object.values(viteServer.environments)) {
        invalidateGraphModules(env.moduleGraph, virtualIds)
      }
      return
    }

    if (viteServer.moduleGraph) {
      invalidateGraphModules(viteServer.moduleGraph, virtualIds)
    }
  }

  async function emitDtsSafely(
    currentGenerator: Generator,
    emitVirtual: boolean,
  ): Promise<boolean> {
    try {
      await currentGenerator.emitDts()
      if (emitVirtual) {
        await currentGenerator.emitVirtualDts()
      }
      lastDtsError = undefined
      return true
    } catch (err) {
      lastDtsError = err
      if (isDevMode()) {
        logDevError(err)
        return false
      }
      throw err
    }
  }

  async function registerFallbackWatchFiles(
    ctx: UnpluginBuildContext,
    baseTarget: string,
    baseVirtualId: string,
    fullId: string,
    localesDir: string,
  ): Promise<void> {
    const existing = virtualDeps.get(baseVirtualId)
    const fallbackDeps = new Set<string>(existing)

    for (const candidate of collectCandidatePathsForTarget(
      baseTarget,
      localesDir,
      knownLocaleFiles,
    )) {
      fallbackDeps.add(candidate)
    }

    if (baseTarget === 'locales') {
      try {
        const files = await readLocaleFiles(localesDir)
        for (const file of files) {
          fallbackDeps.add(path.resolve(file.absolute))
          fallbackDeps.add(toRealPath(file.absolute))
        }
      } catch {
        // Ignore scan error during fallback watch registration
      }
    } else if (baseTarget.startsWith('namespace/')) {
      const ns = baseTarget.slice('namespace/'.length)
      try {
        const byLocale = await readLocaleNamespaces(localesDir)
        for (const files of Object.values(byLocale)) {
          for (const file of files) {
            if (file.name === ns) {
              fallbackDeps.add(path.resolve(file.absolute))
              fallbackDeps.add(toRealPath(file.absolute))
            }
          }
        }
      } catch {
        // Ignore scan error during fallback watch registration
      }
    }

    for (const dep of fallbackDeps) {
      addWatchedFile(ctx, dep)
    }
    virtualDeps.set(baseVirtualId, fallbackDeps)
    if (fullId !== baseVirtualId) {
      virtualDeps.set(fullId, fallbackDeps)
    }
    syncExternalWatchers()
  }

  return {
    name: 'kanjou',
    enforce: 'pre',

    async buildStart() {
      this.addWatchFile(configFilePath)

      let initialized: { config: Config; generator: Generator }
      try {
        initialized = ensureInitialized()
      } catch (err) {
        if (isDevMode()) {
          logDevError(err)
          return
        }
        throw err
      }

      const { config: currentConfig, generator: currentGenerator } = initialized
      this.addWatchFile(realLocalesDir)
      const resolvedLocalesLink = path.resolve(currentConfig.localesDir)
      if (resolvedLocalesLink !== realLocalesDir) {
        this.addWatchFile(resolvedLocalesLink)
      }
      await syncKnownFiles()

      for (const file of knownLocaleFiles) {
        addWatchedFile(this, file)
      }
      for (const file of baseWatchFiles) {
        addWatchedFile(this, file)
      }
      syncExternalWatchers()
      ensureBuildWatchSentinel(this)

      if (currentConfig.dts !== false) {
        await emitDtsSafely(currentGenerator, true)
      }
    },

    resolveId(id, importer) {
      if (id.startsWith(VIRTUAL_PREFIX)) {
        const stripped = stripVirtualQuery(id)
        if (importer !== undefined) {
          virtualImporters.set('\0' + id, importer)
          virtualImporters.set('\0' + stripped, importer)
        }
        if (id.startsWith(INTERNAL_ROUTE_PREFIX) && !importer?.startsWith(RESOLVED_PREFIX)) {
          const importerSuffix = importer ? ` (imported from "${importer}")` : ''
          const err = withPluginErrorMeta(
            new KanjouPluginError(
              `Internal virtual module "${id}" cannot be imported directly${importerSuffix}.`,
              {
                virtualId: id,
                ...(config ? { searchPaths: [config.localesDir] } : {}),
              },
            ),
            importer,
          )
          this.error(err)
          return undefined
        }
        return '\0' + id
      }
    },

    async load(id) {
      if (!id.startsWith(RESOLVED_PREFIX)) return

      if (lastConfigError !== undefined) {
        const baseTarget = stripVirtualQuery(id.slice(RESOLVED_PREFIX.length))
        const baseVirtualId = RESOLVED_PREFIX + baseTarget
        failedVirtualIds.add(id)
        failedVirtualIds.add(baseVirtualId)
        this.addWatchFile(configFilePath)
        this.error(withPluginErrorMeta(lastConfigError, configFilePath))
        return undefined
      }

      const { config: currentConfig, generator: currentGenerator } = ensureInitialized()
      if (buildWatchSentinelFile) {
        this.addWatchFile(buildWatchSentinelFile)
      }

      const rawTarget = id.slice(RESOLVED_PREFIX.length)
      const baseTarget = stripVirtualQuery(rawTarget)
      const baseVirtualId = RESOLVED_PREFIX + baseTarget
      const isInternal = baseTarget.startsWith('__internal/')
      const importer = virtualImporters.get(id) ?? virtualImporters.get(baseVirtualId)

      if (
        lastDtsError !== undefined &&
        currentConfig.dts !== false &&
        isDevMode() &&
        (baseTarget === 'locales' ||
          (baseTarget.startsWith('namespace/') &&
            NAMESPACE_RE.test(baseTarget.slice('namespace/'.length))) ||
          isBaseLocaleVirtualId(baseVirtualId, currentConfig.baseLocale))
      ) {
        await registerFallbackWatchFiles(
          this,
          baseTarget,
          baseVirtualId,
          id,
          currentConfig.localesDir,
        )
        failedVirtualIds.add(id)
        failedVirtualIds.add(baseVirtualId)
        this.error(withPluginErrorMeta(lastDtsError, importer))
        return undefined
      }

      let mod: Awaited<ReturnType<Generator['virtual']>>
      try {
        mod = await currentGenerator.virtual(rawTarget, { internal: isInternal })
        if (!mod && rawTarget.includes('?')) {
          mod = await currentGenerator.virtual(baseTarget, { internal: isInternal })
        }
      } catch (err) {
        await registerFallbackWatchFiles(
          this,
          baseTarget,
          baseVirtualId,
          id,
          currentConfig.localesDir,
        )
        failedVirtualIds.add(id)
        failedVirtualIds.add(baseVirtualId)
        this.error(withPluginErrorMeta(err, importer))
        return undefined
      }

      if (!mod) {
        const err = await buildInvalidVirtualModuleError(
          baseTarget,
          currentConfig.localesDir,
          importer,
        )
        this.error(err)
        return undefined
      }

      const depSet = new Set<string>()
      const modWithDirs = mod as typeof mod & VirtualModuleWithDirs
      const watchPaths = [
        ...mod.watchFiles,
        ...(Array.isArray(modWithDirs.watchDirs) ? modWithDirs.watchDirs : []),
      ]
      for (const file of watchPaths) {
        const resolvedFile = path.resolve(file)
        const realFile = toRealPath(file)
        depSet.add(resolvedFile)
        depSet.add(realFile)
        addWatchedFile(this, resolvedFile)
        if (realFile !== resolvedFile) {
          addWatchedFile(this, realFile)
        }
      }
      virtualDeps.set(baseVirtualId, depSet)
      if (id !== baseVirtualId) {
        virtualDeps.set(id, depSet)
      }
      syncExternalWatchers()
      failedVirtualIds.delete(id)
      failedVirtualIds.delete(baseVirtualId)

      return mod.code
    },

    async watchChange(id, change) {
      if (isDeclarationFile(id)) return

      const resolvedId = path.resolve(id)
      const realId = toRealPath(id)

      if (buildWatchSentinelFile && realId === toRealPath(buildWatchSentinelFile)) {
        await syncKnownFiles()
        return
      }

      if (realId === toRealPath(configFilePath)) {
        const prevIds = [...virtualDeps.keys()]
        try {
          reloadConfig(rootDir)
        } catch (err) {
          invalidateViteModules(prevIds)
          if (isDevMode()) {
            logDevError(err)
            return
          }
          throw err
        }

        await syncKnownFiles()
        syncExternalWatchers()
        invalidateViteModules(prevIds)
        if (config?.dts !== false && generator) {
          await emitDtsSafely(generator, true)
        }
        return
      }

      if (lastConfigError !== undefined && (!config || !generator)) return

      const { config: currentConfig, generator: currentGenerator } = ensureInitialized()
      const nextRealLocalesDir = toRealPath(currentConfig.localesDir)
      const localesTargetSwapped = nextRealLocalesDir !== realLocalesDir
      if (localesTargetSwapped) {
        realLocalesDir = nextRealLocalesDir
        knownLocaleFiles = new Set<string>()
        baseWatchFiles = new Set<string>()
        recentStructuralFiles.clear()
        for (const vid of virtualDeps.keys()) {
          virtualDeps.set(vid, new Set<string>())
        }
        lastDtsError = undefined
        syncExternalWatchers()
      }

      const isTrackedDep = hasTrackedDep(resolvedId, realId)
      const isBaseTrackedDep = baseWatchFiles.has(resolvedId) || baseWatchFiles.has(realId)
      const insideLocales = isInsideDir(realLocalesDir, realId)

      if (!insideLocales && !isTrackedDep && !isBaseTrackedDep && !localesTargetSwapped) return
      if (
        insideLocales &&
        path.extname(realId) !== '' &&
        !isLocaleSourceFile(realId) &&
        !isTrackedDep &&
        !isBaseTrackedDep
      ) {
        return
      }

      const event = change?.event
      const isStructural =
        localesTargetSwapped ||
        event === 'create' ||
        event === 'delete' ||
        (insideLocales &&
          isLocaleSourceFile(realId) &&
          (!knownLocaleFiles.has(realId) || !existsSync(realId)))

      if (!isLocaleSourceFile(realId) && !isStructural && !isTrackedDep && !isBaseTrackedDep) return

      if (event === 'create' || event === 'delete' || localesTargetSwapped) {
        recentStructuralFiles.add(realId)
        recentStructuralFiles.add(resolvedId)
      } else if (event === 'update' && knownLocaleFiles.has(realId) && existsSync(realId)) {
        recentStructuralFiles.delete(realId)
        recentStructuralFiles.delete(resolvedId)
      }

      const affectedIds = collectAffectedVirtualIds(
        resolvedId,
        realId,
        localesTargetSwapped,
        isStructural,
      )
      invalidateViteModules(affectedIds)

      if (isStructural) {
        await syncKnownFiles()
        syncExternalWatchers()
      }

      if (currentConfig.dts === false) return

      const rel = insideLocales ? path.relative(realLocalesDir, realId) : undefined
      const affectsBaseLocale =
        isStructural ||
        isBaseTrackedDep ||
        (rel !== undefined && extractLocaleFromRelative(rel) === currentConfig.baseLocale) ||
        affectedIds.some((vid) => isBaseLocaleVirtualId(vid, currentConfig.baseLocale))

      if (affectsBaseLocale) {
        const hadDtsError = lastDtsError !== undefined
        const ok = await emitDtsSafely(currentGenerator, isStructural)
        if (!ok || hadDtsError !== (lastDtsError !== undefined)) {
          invalidateViteModules(collectAggregateVirtualIds())
        }
      }
    },

    vite: {
      configResolved(resolvedConfig) {
        const typed = resolvedConfig as ViteResolvedConfigLike
        const nextRoot = path.resolve(typed.root ?? rootDir)
        viteCommand = typed.command
        viteIsBuildWatch = Boolean(typed.build?.watch)
        viteBuildOutDirs = collectViteBuildOutDirs(typed, nextRoot)
        if (!config || nextRoot !== rootDir) {
          reloadConfig(nextRoot)
        } else {
          validateDtsOutDir(config)
        }
      },

      configureServer(server) {
        viteServer = server as ViteDevServerLike
        try {
          ensureInitialized()
        } catch (err) {
          if (!isDevMode()) throw err
          logDevError(err)
          return
        }
        syncExternalWatchers()
        viteServer.httpServer?.once('close', () => {
          cleanupDevWatchers()
          viteServer = undefined
        })
      },

      closeWatcher() {
        cleanupBuildWatchers()
      },

      closeBundle() {
        const meta = (this as { meta?: PluginBuildMetaLike }).meta
        if (!viteServer && !meta?.watchMode) {
          cleanupBuildWatchers()
        }
      },

      async hotUpdate({ type, file, modules }) {
        const resolvedFile = path.resolve(file)
        const realFile = toRealPath(file)

        if (realFile === toRealPath(configFilePath)) {
          const affectedIds = [...virtualDeps.keys()]
          if (lastConfigError !== undefined) {
            throw withPluginErrorMeta(lastConfigError, configFilePath)
          }
          reloadConfig(rootDir)
          await syncKnownFiles()
          syncExternalWatchers()

          const extra: typeof modules = []
          let recoveredFailedVirtual = false
          for (const vid of affectedIds) {
            const mod = this.environment.moduleGraph.getModuleById(vid)
            if (mod && !modules.includes(mod) && !extra.includes(mod)) {
              this.environment.moduleGraph.invalidateModule(mod)
              extra.push(mod)
            } else if (failedVirtualIds.has(vid) || failedVirtualIds.has(stripVirtualQuery(vid))) {
              recoveredFailedVirtual = true
              const importer =
                virtualImporters.get(vid) ?? virtualImporters.get(stripVirtualQuery(vid))
              const importerMod = importer
                ? this.environment.moduleGraph.getModuleById(importer)
                : undefined
              if (importerMod && !modules.includes(importerMod) && !extra.includes(importerMod)) {
                this.environment.moduleGraph.invalidateModule(importerMod)
                extra.push(importerMod)
              }
            }
          }
          if (modules.length === 0 && extra.length === 0) {
            if (recoveredFailedVirtual || failedVirtualIds.size > 0) {
              const env = this.environment as { name?: string; hot?: ViteHotChannelLike }
              if (env.name === undefined || env.name === 'client') {
                env.hot?.send({ type: 'full-reload', path: '*' })
              }
            }
            return
          }
          return [...modules, ...extra]
        }

        if (lastConfigError !== undefined) {
          throw withPluginErrorMeta(lastConfigError, configFilePath)
        }

        const { config: currentConfig, generator: currentGenerator } = ensureInitialized()
        const nextRealLocalesDir = toRealPath(currentConfig.localesDir)
        const localesTargetSwapped = nextRealLocalesDir !== realLocalesDir
        if (localesTargetSwapped) {
          realLocalesDir = nextRealLocalesDir
          knownLocaleFiles = new Set<string>()
          baseWatchFiles = new Set<string>()
          recentStructuralFiles.clear()
          for (const vid of virtualDeps.keys()) {
            virtualDeps.set(vid, new Set<string>())
          }
          lastDtsError = undefined
          syncExternalWatchers()
        }

        const isTrackedDep = hasTrackedDep(resolvedFile, realFile)
        const isBaseTrackedDep = baseWatchFiles.has(resolvedFile) || baseWatchFiles.has(realFile)
        const insideLocales = isInsideDir(realLocalesDir, realFile)

        const isHandled =
          localesTargetSwapped ||
          isTrackedDep ||
          isBaseTrackedDep ||
          (insideLocales &&
            (isLocaleSourceFile(realFile) ||
              type === 'create' ||
              type === 'delete' ||
              recentStructuralFiles.has(realFile)))

        if (!isHandled) return

        const isStructural =
          localesTargetSwapped ||
          type === 'create' ||
          type === 'delete' ||
          recentStructuralFiles.has(realFile) ||
          recentStructuralFiles.has(resolvedFile) ||
          !knownLocaleFiles.has(realFile) ||
          !existsSync(realFile)

        const affectedIds = collectAffectedVirtualIds(
          resolvedFile,
          realFile,
          localesTargetSwapped,
          isStructural,
        )

        if (type !== 'delete' && existsSync(realFile)) {
          if (
            lastDtsError !== undefined &&
            currentConfig.dts !== false &&
            (isStructural ||
              isBaseTrackedDep ||
              (insideLocales &&
                extractLocaleFromRelative(path.relative(realLocalesDir, realFile)) ===
                  currentConfig.baseLocale) ||
              affectedIds.some((vid) => isBaseLocaleVirtualId(vid, currentConfig.baseLocale)))
          ) {
            throw withPluginErrorMeta(lastDtsError, realFile)
          }

          const internalTargetsToValidate = new Set<string>()
          if (insideLocales && isLocaleSourceFile(realFile)) {
            const rel = path.relative(realLocalesDir, realFile)
            const changedLocale = extractLocaleFromRelative(rel)
            const changedNs = extractNamespaceFromRelative(rel)
            const internalTarget =
              changedNs !== undefined
                ? `__internal/namespace/${changedLocale}/${changedNs}`
                : `__internal/locale/${changedLocale}`
            const internalVid = `${RESOLVED_PREFIX}${internalTarget}`
            const hasInternalInGraph =
              this.environment.moduleGraph.getModuleById(internalVid) !== undefined ||
              affectedIds.some((vid) => stripVirtualQuery(vid) === internalVid)
            if (hasInternalInGraph) {
              internalTargetsToValidate.add(internalTarget)
            }
          }
          if (isTrackedDep) {
            for (const vid of affectedIds) {
              const baseVid = stripVirtualQuery(vid)
              if (
                baseVid.startsWith(INTERNAL_LOCALE_PREFIX) ||
                baseVid.startsWith(INTERNAL_NAMESPACE_PREFIX)
              ) {
                internalTargetsToValidate.add(baseVid.slice(RESOLVED_PREFIX.length))
              }
            }
          }
          if (internalTargetsToValidate.size > 0) {
            try {
              await Promise.all(
                [...internalTargetsToValidate].map((internalTarget) =>
                  currentGenerator.virtual(internalTarget, { internal: true }),
                ),
              )
            } catch (err) {
              throw withPluginErrorMeta(err, realFile)
            }
          }
        }

        if (affectedIds.length === 0) return

        const extra: typeof modules = []
        let recoveredFailedVirtual = false
        for (const vid of affectedIds) {
          const mod = this.environment.moduleGraph.getModuleById(vid)
          if (mod && !modules.includes(mod) && !extra.includes(mod)) {
            this.environment.moduleGraph.invalidateModule(mod)
            extra.push(mod)
          } else if (failedVirtualIds.has(vid) || failedVirtualIds.has(stripVirtualQuery(vid))) {
            recoveredFailedVirtual = true
            const importer =
              virtualImporters.get(vid) ?? virtualImporters.get(stripVirtualQuery(vid))
            const importerMod = importer
              ? this.environment.moduleGraph.getModuleById(importer)
              : undefined
            if (importerMod && !modules.includes(importerMod) && !extra.includes(importerMod)) {
              this.environment.moduleGraph.invalidateModule(importerMod)
              extra.push(importerMod)
            }
          }
        }

        if (modules.length === 0 && extra.length === 0) {
          if (recoveredFailedVirtual) {
            const env = this.environment as { name?: string; hot?: ViteHotChannelLike }
            if (env.name === undefined || env.name === 'client') {
              env.hot?.send({ type: 'full-reload', path: '*' })
            }
          }
          return
        }

        return [...modules, ...extra]
      },
    },
  }
}

export const kanjou: UnpluginInstance<ConfigInput | undefined, false> =
  createUnplugin(kanjouPluginFactory)
