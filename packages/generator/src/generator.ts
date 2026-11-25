import type { Model } from 'messageformat'
import type { Options as PrettierOptions } from 'prettier'

import { parseMessage, validate, visit } from 'messageformat'
import fs from 'node:fs/promises'
import path from 'node:path'
import prettier from 'prettier'

import type { Config, KanjouTarget } from './config'
import type { LocaleEntries, ParsedFile } from './loader'

import { diffKeySets, diffNamespaceSets } from './compare'
import { compileMessage, createConstantPool, createRuntimeImports } from './compiler'
import {
  KanjouAggregateBuildError,
  KanjouBuildError,
  KanjouLoadError,
  KanjouMessageError,
} from './errors'
import {
  canonicalizeLocale,
  compareStrings,
  loadWithDependencies,
  NAMESPACE_RE,
  readAllLocales,
  resolveWatchTargets,
} from './loader'

export interface TypeProperty {
  type: string
  name: string
}

export interface DtsStructure {
  locales: string[]
  namespaces: string[]
  messages: Record<string, TypeProperty[]>
  parts: Record<string, string[]>
}

export interface CompileResult {
  locale: string
  namespace?: string | undefined
  inputFile: string
  outputFile: string
}

export interface VirtualModule {
  code: string
  watchFiles: string[]
}

export interface CompileMessagesOptions {
  target?: KanjouTarget | undefined
}

export interface VirtualOptions {
  internal?: boolean | undefined
}

const SIMPLE_IDENT_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/
const BUILTIN_FUNCTIONS = new Set([
  'string',
  'number',
  'integer',
  'offset',
  'currency',
  'percent',
  'unit',
  'date',
  'time',
  'datetime',
])
const NUMBER_LIKE_FUNCTIONS = new Set([
  'number',
  'integer',
  'offset',
  'currency',
  'percent',
  'unit',
])
const DATE_LIKE_FUNCTIONS = new Set(['date', 'time', 'datetime'])

type BuiltinInputDomain = 'any' | 'number' | 'datetime' | 'conflict'

interface InputParamRequirement {
  builtin: BuiltinInputDomain | null
  hasCustom: boolean
}

function formatObjectKey(key: string): string {
  if (key === '__proto__') return '["__proto__"]'
  if (SIMPLE_IDENT_RE.test(key)) return key
  return JSON.stringify(key)
}

function throwCollectedBuildErrors(errors: readonly KanjouBuildError[]): never {
  if (errors.length === 1) throw errors[0]
  throw new KanjouAggregateBuildError(errors)
}

function flattenBuildErrors(err: unknown, fallbackPath: string): KanjouBuildError[] {
  if (err instanceof KanjouAggregateBuildError) return [...err.errors]
  if (err instanceof KanjouBuildError) return [err]
  return [
    new KanjouLoadError(err instanceof Error ? err.message : String(err), fallbackPath, {
      cause: err,
    }),
  ]
}

function parseAndValidateMessage(
  source: string,
  filePath: string,
  messageKey: string,
): Model.Message {
  try {
    const ast = parseMessage(source)
    validate(ast)
    return ast
  } catch (err) {
    throw new KanjouMessageError(
      `Invalid message "${messageKey}" in "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
      filePath,
      messageKey,
      { cause: err },
    )
  }
}

function parseCatalogMessages(
  messages: Readonly<Record<string, string>>,
  filePath: string,
): { parsedEntries: Array<[string, Model.Message]>; errors: KanjouMessageError[] } {
  const parsedEntries: Array<[string, Model.Message]> = []
  const errors: KanjouMessageError[] = []

  for (const [key, value] of Object.entries(messages)) {
    try {
      const ast = parseAndValidateMessage(value, filePath, key)
      parsedEntries.push([key, ast])
    } catch (err) {
      if (err instanceof KanjouMessageError) {
        errors.push(err)
      } else {
        throw err
      }
    }
  }

  return { parsedEntries, errors }
}

function compileParsedEntries(
  parsedEntries: ReadonlyArray<readonly [string, Model.Message]>,
  target?: KanjouTarget,
): string {
  const runtimeModule = target === 'react' ? '@kanjou/react' : '@kanjou/core'
  const entries: string[] = []
  const constants = createConstantPool()
  const runtimeImports = createRuntimeImports(runtimeModule)

  for (const [key, ast] of parsedEntries) {
    entries.push(
      `${formatObjectKey(key)}:${compileMessage(ast, constants.hoist, runtimeImports.use)}`,
    )
  }

  return `${runtimeImports.emit()}${constants.emit()}export default {${entries.join(',')}}`
}

export function compileMessages(
  messages: Readonly<Record<string, string>>,
  filePath = '<inline>',
  options?: CompileMessagesOptions,
): string {
  const { parsedEntries, errors } = parseCatalogMessages(messages, filePath)
  if (errors.length > 0) {
    throwCollectedBuildErrors(errors)
  }
  return compileParsedEntries(parsedEntries, options?.target)
}

function mergeBuiltinDomain(
  current: BuiltinInputDomain | null,
  next: BuiltinInputDomain,
): BuiltinInputDomain {
  if (current === null) return next
  if (current === next) return current
  if (current === 'any') return next
  if (next === 'any') return current
  return 'conflict'
}

function domainForFunctionRef(functionRef?: Model.FunctionRef): BuiltinInputDomain | 'custom' {
  if (!functionRef || functionRef.name === 'string') return 'any'
  if (NUMBER_LIKE_FUNCTIONS.has(functionRef.name)) return 'number'
  if (DATE_LIKE_FUNCTIONS.has(functionRef.name)) return 'datetime'
  return 'custom'
}

function extractStaticInputParams(ast: Model.Message): Map<string, InputParamRequirement> {
  const inputs = new Map<string, InputParamRequirement>()
  const locals = new Set<string>()
  const localAliases = new Map<string, string>()

  const recordRequirement = (name: string, domain: BuiltinInputDomain | 'custom'): void => {
    const existing = inputs.get(name) ?? { builtin: null, hasCustom: false }
    if (domain === 'custom') {
      existing.hasCustom = true
    } else {
      existing.builtin = mergeBuiltinDomain(existing.builtin, domain)
    }
    inputs.set(name, existing)
  }

  const resolveInputTarget = (varName: string): string | undefined => {
    if (!locals.has(varName)) return varName
    return localAliases.get(varName)
  }

  const recordExpression = (expr: Model.Expression): void => {
    const domain = domainForFunctionRef(expr.functionRef)
    if (expr.arg?.type === 'variable') {
      const target = resolveInputTarget(expr.arg.name)
      if (target !== undefined) {
        recordRequirement(target, domain)
      }
    }
    if (expr.functionRef?.options) {
      for (const [optKey, optVal] of Object.entries(expr.functionRef.options)) {
        if (optKey.startsWith('u:')) continue
        if (optVal.type === 'variable') {
          const target = resolveInputTarget(optVal.name)
          if (target !== undefined) {
            recordRequirement(target, 'custom')
          }
        }
      }
    }
  }

  const recordPattern = (pattern: Model.Pattern): void => {
    for (const part of pattern) {
      if (typeof part === 'string') continue
      if (part.type === 'expression') {
        recordExpression(part)
      } else if (part.type === 'markup' && part.options) {
        for (const [optKey, optVal] of Object.entries(part.options)) {
          if (optKey.startsWith('u:')) continue
          if (optVal.type === 'variable') {
            const target = resolveInputTarget(optVal.name)
            if (target !== undefined) {
              recordRequirement(target, 'custom')
            }
          }
        }
      }
    }
  }

  for (const decl of ast.declarations) {
    recordExpression(decl.value)
    if (decl.type === 'local') {
      if (
        !decl.value.functionRef &&
        decl.value.arg?.type === 'variable' &&
        !locals.has(decl.value.arg.name)
      ) {
        localAliases.set(decl.name, decl.value.arg.name)
      } else if (
        !decl.value.functionRef &&
        decl.value.arg?.type === 'variable' &&
        localAliases.has(decl.value.arg.name)
      ) {
        localAliases.set(decl.name, localAliases.get(decl.value.arg.name)!)
      }
      locals.add(decl.name)
    }
  }

  if (ast.type === 'message') {
    recordPattern(ast.pattern)
  } else {
    for (const selector of ast.selectors) {
      const target = resolveInputTarget(selector.name)
      if (target !== undefined) {
        recordRequirement(target, 'any')
      }
    }
    for (const variant of ast.variants) {
      recordPattern(variant.value)
    }
  }

  return inputs
}

function isDomainCompatible(
  baseReq: InputParamRequirement,
  targetReq: InputParamRequirement,
): boolean {
  if (baseReq.hasCustom || baseReq.builtin === null) return true
  if (targetReq.builtin === null) return true
  if (targetReq.builtin === 'any') return true
  return baseReq.builtin === targetReq.builtin
}

function validateCatalogAgainstBase(
  baseParsed: ReadonlyMap<string, Model.Message>,
  targetParsed: ReadonlyMap<string, Model.Message>,
  targetFileRelative: string,
  baseLocale: string,
): KanjouMessageError[] {
  const errors: KanjouMessageError[] = []
  const { missingIds, extraIds } = diffKeySets(
    new Set(baseParsed.keys()),
    new Set(targetParsed.keys()),
  )

  for (const missingId of missingIds) {
    errors.push(
      new KanjouMessageError(
        `Missing message "${missingId}" in "${targetFileRelative}" (present in base locale "${baseLocale}")`,
        targetFileRelative,
        missingId,
      ),
    )
  }
  for (const extraId of extraIds) {
    errors.push(
      new KanjouMessageError(
        `Extra message "${extraId}" in "${targetFileRelative}" (not in base locale "${baseLocale}")`,
        targetFileRelative,
        extraId,
      ),
    )
  }

  for (const [key, targetAst] of targetParsed) {
    const baseAst = baseParsed.get(key)
    if (!baseAst) continue

    const baseParams = extractStaticInputParams(baseAst)
    const targetParams = extractStaticInputParams(targetAst)

    for (const [varName, targetReq] of targetParams) {
      const baseReq = baseParams.get(varName)
      if (!baseReq) {
        errors.push(
          new KanjouMessageError(
            `Message "${key}" in "${targetFileRelative}" requires input variable "$${varName}" which is not present in base locale "${baseLocale}"`,
            targetFileRelative,
            key,
          ),
        )
        continue
      }
      if (!isDomainCompatible(baseReq, targetReq)) {
        errors.push(
          new KanjouMessageError(
            `Message "${key}" in "${targetFileRelative}" narrows input variable "$${varName}" from "${baseReq.builtin}" to "${targetReq.builtin}" relative to base locale "${baseLocale}"`,
            targetFileRelative,
            key,
          ),
        )
      }
    }
  }

  return errors
}

async function computeWatchSignature(watchFiles: readonly string[]): Promise<string | null> {
  try {
    const parts = await Promise.all(
      watchFiles.map(async (filePath) => {
        const [lstat, stat] = await Promise.all([
          fs.lstat(filePath, { bigint: true }),
          fs.stat(filePath, { bigint: true }),
        ])
        return `${filePath}:${lstat.mtimeNs.toString()}:${stat.mtimeNs.toString()}:${stat.size.toString()}:${stat.ino.toString()}`
      }),
    )
    return parts.join('\n')
  } catch {
    return null
  }
}

async function pruneStaleMjsFiles(
  outDir: string,
  expectedOutputs: ReadonlySet<string>,
): Promise<void> {
  async function walk(dir: string, isRoot: boolean): Promise<boolean> {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return false
    }

    const dirPromises: Promise<boolean>[] = []
    const unlinkPromises: Promise<void>[] = []

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        dirPromises.push(
          walk(fullPath, false).then(async (becameEmpty) => {
            if (becameEmpty) {
              await fs.rmdir(fullPath).catch(() => undefined)
            }
            return becameEmpty
          }),
        )
      } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
        if (!expectedOutputs.has(path.resolve(fullPath))) {
          unlinkPromises.push(fs.unlink(fullPath))
        }
      }
    }

    await Promise.all([...dirPromises, ...unlinkPromises])

    if (isRoot) return false
    const remaining = await fs.readdir(dir).catch(() => ['non-empty'])
    return remaining.length === 0
  }

  await walk(outDir, true)
}

interface BaseLocaleData {
  messages: Record<string, string>
  parsedByKey: Map<string, Model.Message>
  keyToFile: Map<string, string>
  locales: string[]
  namespaces: string[]
  watchFiles: string[]
}

interface CachedCompileFile {
  readonly signature: string
  readonly target: KanjouTarget
  readonly watchFiles: string[]
  readonly parsedMap: Map<string, Model.Message>
  readonly code: string
}

interface CachedFormattedDts {
  readonly rawCode: string
  readonly prettierKey: string
  readonly formattedCode: string
}

export class Generator {
  private compileFileCache = new Map<string, CachedCompileFile>()
  private dtsFormatCache = new Map<string, CachedFormattedDts>()

  constructor(public config: Config) {}

  private assertBaseLocalePresent(entries: LocaleEntries): void {
    if (entries.layout === 'flat') {
      const baseFile = entries.localeFiles.find((file) => file.name === this.config.baseLocale)
      if (!baseFile) {
        throw new KanjouLoadError(
          `Base locale "${this.config.baseLocale}" not found in "${this.config.localesDir}"`,
          this.config.localesDir,
        )
      }
      return
    }

    const baseNsFiles = entries.localeNamespaces[this.config.baseLocale]
    if (!baseNsFiles || baseNsFiles.length === 0) {
      throw new KanjouLoadError(
        `Base locale "${this.config.baseLocale}" not found in "${this.config.localesDir}"`,
        this.config.localesDir,
      )
    }
  }

  private collectNamespaceParityErrors(entries: LocaleEntries): KanjouLoadError[] {
    if (entries.layout !== 'namespace') return []
    const baseNsFiles = entries.localeNamespaces[this.config.baseLocale] ?? []
    const baseNsSet = new Set(baseNsFiles.map((file) => file.name))
    const errors: KanjouLoadError[] = []

    for (const locale of entries.locales) {
      if (locale === this.config.baseLocale) continue
      const targetFiles = entries.localeNamespaces[locale] ?? []
      const targetByName = new Map(targetFiles.map((file) => [file.name, file]))
      const { missingNamespaces, extraNamespaces } = diffNamespaceSets(
        baseNsSet,
        new Set(targetByName.keys()),
      )

      for (const ns of missingNamespaces) {
        errors.push(
          new KanjouLoadError(
            `Locale "${locale}" is missing namespace "${ns}" from base locale "${this.config.baseLocale}"`,
            path.join(this.config.localesDir, locale),
          ),
        )
      }
      for (const ns of extraNamespaces) {
        const extraFile = targetByName.get(ns)
        errors.push(
          new KanjouLoadError(
            `Locale "${locale}" has extra namespace "${ns}" not in base locale "${this.config.baseLocale}"`,
            extraFile?.relative ?? path.join(this.config.localesDir, locale, ns),
          ),
        )
      }
    }

    return errors
  }

  private async loadAndCompileFile(file: ParsedFile): Promise<{
    parsedMap: Map<string, Model.Message>
    code: string
    errors: KanjouMessageError[]
  }> {
    const cached = this.compileFileCache.get(file.absolute)
    if (cached && cached.target === this.config.target) {
      const currentSig = await computeWatchSignature(cached.watchFiles)
      if (currentSig !== null && currentSig === cached.signature) {
        return { parsedMap: cached.parsedMap, code: cached.code, errors: [] }
      }
    }

    const loaded = await loadWithDependencies(file)
    const { parsedEntries, errors } = parseCatalogMessages(loaded.messages, file.relative)
    if (errors.length > 0) {
      this.compileFileCache.delete(file.absolute)
      return { parsedMap: new Map(parsedEntries), code: '', errors }
    }

    const code = compileParsedEntries(parsedEntries, this.config.target)
    const parsedMap = new Map(parsedEntries)
    const signature = await computeWatchSignature(loaded.watchFiles)
    if (signature !== null) {
      this.compileFileCache.set(file.absolute, {
        signature,
        target: this.config.target,
        watchFiles: loaded.watchFiles,
        parsedMap,
        code,
      })
    }

    return { parsedMap, code, errors: [] }
  }

  async compile(): Promise<CompileResult[]> {
    const entries = await readAllLocales(this.config.localesDir)
    this.assertBaseLocalePresent(entries)

    const errors: KanjouBuildError[] = [...this.collectNamespaceParityErrors(entries)]

    interface FileTask {
      locale: string
      namespace?: string | undefined
      file: ParsedFile
      relativeName: string
      outputFile: string
    }

    const tasks: FileTask[] = []
    if (entries.layout === 'flat') {
      for (const file of entries.localeFiles) {
        tasks.push({
          locale: file.name,
          file,
          relativeName: file.name,
          outputFile: path.join(this.config.compile.outDir, `${file.name}.mjs`),
        })
      }
    } else {
      for (const locale of entries.locales) {
        const files = entries.localeNamespaces[locale] ?? []
        for (const file of files) {
          const relativeName = path.join(locale, file.name)
          tasks.push({
            locale,
            namespace: file.name,
            file,
            relativeName,
            outputFile: path.join(this.config.compile.outDir, `${relativeName}.mjs`),
          })
        }
      }
    }

    const settled = await Promise.allSettled(
      tasks.map(async (task) => {
        const compiled = await this.loadAndCompileFile(task.file)
        return { task, compiled }
      }),
    )

    const parsedByTaskKey = new Map<string, Map<string, Model.Message>>()
    const staged: Array<{ result: CompileResult; outputFile: string; code: string }> = []

    for (let i = 0; i < settled.length; i++) {
      const outcome = settled[i]
      const task = tasks[i]
      if (!outcome || !task) continue
      if (outcome.status === 'rejected') {
        errors.push(...flattenBuildErrors(outcome.reason, task.file.relative))
        continue
      }
      const { compiled } = outcome.value
      if (compiled.errors.length > 0) {
        errors.push(...compiled.errors)
        continue
      }

      const taskKey = task.namespace ? `${task.locale}\0${task.namespace}` : task.locale
      parsedByTaskKey.set(taskKey, compiled.parsedMap)
      staged.push({
        outputFile: task.outputFile,
        code: compiled.code,
        result: {
          locale: task.locale,
          ...(task.namespace !== undefined ? { namespace: task.namespace } : {}),
          inputFile: task.file.relative,
          outputFile: task.outputFile,
        },
      })
    }

    for (const task of tasks) {
      if (task.locale === this.config.baseLocale) continue
      const baseKey = task.namespace
        ? `${this.config.baseLocale}\0${task.namespace}`
        : this.config.baseLocale
      const targetKey = task.namespace ? `${task.locale}\0${task.namespace}` : task.locale
      const baseParsed = parsedByTaskKey.get(baseKey)
      const targetParsed = parsedByTaskKey.get(targetKey)
      if (!baseParsed || !targetParsed) continue

      errors.push(
        ...validateCatalogAgainstBase(
          baseParsed,
          targetParsed,
          task.file.relative,
          this.config.baseLocale,
        ),
      )
    }

    if (errors.length > 0) {
      throwCollectedBuildErrors(errors)
    }

    const expectedOutputs = new Set(staged.map((item) => path.resolve(item.outputFile)))
    await Promise.all(
      staged.map(async ({ outputFile, code }) => {
        const existing = await fs.readFile(outputFile, 'utf-8').catch(() => undefined)
        if (existing !== code) {
          await this.writeFile(outputFile, code)
        }
      }),
    )

    await pruneStaleMjsFiles(this.config.compile.outDir, expectedOutputs)

    return staged.map((item) => item.result)
  }

  async emitDts(): Promise<string[]> {
    if (this.config.dts === false) return []

    const base = await this.loadBaseLocaleData()
    const dtsStructure = this.buildDtsStructure(base.parsedByKey, base.locales, base.namespaces)
    const rawCode = this.dtsRawToString(dtsStructure)
    const outPath = path.join(this.config.dts.outDir, 'locales.kanjou.d.ts')
    const code = await this.formatDtsCodeCached(outPath, rawCode)

    const existing = await fs.readFile(outPath, 'utf-8').catch(() => undefined)
    if (existing !== code) {
      await this.writeFile(outPath, code)
    }
    return [outPath]
  }

  async emitVirtualDts(): Promise<string[]> {
    if (this.config.dts === false) return []

    const entries = await readAllLocales(this.config.localesDir)
    this.assertBaseLocalePresent(entries)
    const parityErrors = this.collectNamespaceParityErrors(entries)
    if (parityErrors.length > 0) {
      throwCollectedBuildErrors(parityErrors)
    }

    const targetModule = this.config.target === 'core' ? '@kanjou/core' : '@kanjou/react'
    const serializedModule = JSON.stringify(targetModule)
    const outPath = path.join(this.config.dts.outDir, 'virtual.kanjou.d.ts')

    let rawCode: string
    if (entries.layout === 'flat') {
      rawCode = `declare module 'virtual:kanjou/locales' {
  const locales: Record<
    import(${serializedModule}).Locale,
    () => Promise<{ readonly default: Readonly<Record<string, import(${serializedModule}).Message>> }>
  >;
  export default locales;
}
`
    } else {
      const baseNsFiles = entries.localeNamespaces[this.config.baseLocale] ?? []
      const namespaces = baseNsFiles.map((file) => file.name).sort(compareStrings)

      if (namespaces.length === 0) {
        rawCode = '// No kanjou namespaces discovered\n'
      } else {
        rawCode =
          namespaces
            .map(
              (ns) => `declare module ${JSON.stringify(`virtual:kanjou/namespace/${ns}`)} {
  const locales: Record<
    import(${serializedModule}).Locale,
    () => Promise<{ readonly default: Readonly<Record<string, import(${serializedModule}).Message>> }>
  >;
  export default locales;
}`,
            )
            .join('\n\n') + '\n'
      }
    }

    const code = await this.formatDtsCodeCached(outPath, rawCode)
    const existing = await fs.readFile(outPath, 'utf-8').catch(() => undefined)
    if (existing !== code) {
      await this.writeFile(outPath, code)
    }
    return [outPath]
  }

  async virtual(
    target: 'locales' | `namespace/${string}` | (string & {}),
    options?: VirtualOptions,
  ): Promise<VirtualModule | null> {
    if (target === 'locales') return await this.virtualLocales()
    if (target.startsWith('namespace/')) {
      return await this.virtualNamespaceRoute(target.slice('namespace/'.length))
    }
    if (options?.internal && target.startsWith('__internal/locale/')) {
      return await this.virtualInternalLocale(target.slice('__internal/locale/'.length))
    }
    if (options?.internal && target.startsWith('__internal/namespace/')) {
      return await this.virtualInternalNamespace(target.slice('__internal/namespace/'.length))
    }
    return null
  }

  private async virtualLocales(): Promise<VirtualModule | null> {
    const entries = await readAllLocales(this.config.localesDir)
    if (entries.layout !== 'flat') return null
    this.assertBaseLocalePresent(entries)

    const locales = entries.localeFiles.map((file) => file.name)
    const watchTargets = await Promise.all(
      entries.localeFiles.map((file) => resolveWatchTargets(file.absolute)),
    )
    return {
      code: this.virtualLocalesToString(locales),
      watchFiles: Array.from(new Set(watchTargets.flat())).sort(compareStrings),
    }
  }

  private async virtualNamespaceRoute(namespaceName: string): Promise<VirtualModule | null> {
    if (!NAMESPACE_RE.test(namespaceName)) return null
    const entries = await readAllLocales(this.config.localesDir)
    if (entries.layout !== 'namespace') return null
    this.assertBaseLocalePresent(entries)
    const parityErrors = this.collectNamespaceParityErrors(entries)
    if (parityErrors.length > 0) {
      throwCollectedBuildErrors(parityErrors)
    }

    const matchingLocales: string[] = []
    const matchedFiles: ParsedFile[] = []
    for (const locale of entries.locales) {
      const file = (entries.localeNamespaces[locale] ?? []).find(
        (entry) => entry.name === namespaceName,
      )
      if (file) {
        matchingLocales.push(locale)
        matchedFiles.push(file)
      }
    }

    if (matchingLocales.length === 0) return null

    const watchSets = await Promise.all(
      matchedFiles.map((file) => resolveWatchTargets(file.absolute)),
    )

    const entriesCode = matchingLocales.map(
      (locale) =>
        `  [${JSON.stringify(locale)}]: () => import(${JSON.stringify(`virtual:kanjou/__internal/namespace/${locale}/${namespaceName}`)})`,
    )
    return {
      code: `export default {\n${entriesCode.join(',\n')}\n}`,
      watchFiles: Array.from(new Set(watchSets.flat())).sort(compareStrings),
    }
  }

  private async virtualInternalLocale(localeRaw: string): Promise<VirtualModule | null> {
    let locale: string
    try {
      locale = canonicalizeLocale(localeRaw)
    } catch {
      return null
    }
    const entries = await readAllLocales(this.config.localesDir)
    if (entries.layout !== 'flat') return null
    this.assertBaseLocalePresent(entries)

    const localeFile = entries.localeFiles.find((file) => file.name === locale)
    if (!localeFile) return null

    const loaded = await loadWithDependencies(localeFile)
    const { parsedEntries, errors: parseErrors } = parseCatalogMessages(
      loaded.messages,
      localeFile.relative,
    )
    const errors: KanjouBuildError[] = [...parseErrors]

    if (locale !== this.config.baseLocale) {
      const baseFile = entries.localeFiles.find((file) => file.name === this.config.baseLocale)
      if (baseFile) {
        const baseLoaded = await loadWithDependencies(baseFile)
        const baseParsed = parseCatalogMessages(baseLoaded.messages, baseFile.relative)
        if (baseParsed.errors.length > 0) {
          errors.push(...baseParsed.errors)
        } else if (parseErrors.length === 0) {
          errors.push(
            ...validateCatalogAgainstBase(
              new Map(baseParsed.parsedEntries),
              new Map(parsedEntries),
              localeFile.relative,
              this.config.baseLocale,
            ),
          )
        }
      }
    }

    if (errors.length > 0) {
      throwCollectedBuildErrors(errors)
    }

    return {
      code: compileParsedEntries(parsedEntries, this.config.target),
      watchFiles: loaded.watchFiles,
    }
  }

  private async virtualInternalNamespace(target: string): Promise<VirtualModule | null> {
    const slash = target.indexOf('/')
    if (slash === -1) return null
    const localeRaw = target.slice(0, slash)
    const namespaceRaw = target.slice(slash + 1)
    if (!NAMESPACE_RE.test(namespaceRaw)) return null

    let locale: string
    try {
      locale = canonicalizeLocale(localeRaw)
    } catch {
      return null
    }

    const entries = await readAllLocales(this.config.localesDir)
    if (entries.layout !== 'namespace') return null
    this.assertBaseLocalePresent(entries)
    const parityErrors = this.collectNamespaceParityErrors(entries)
    if (parityErrors.length > 0) {
      throwCollectedBuildErrors(parityErrors)
    }

    const nsFile = (entries.localeNamespaces[locale] ?? []).find(
      (file) => file.name === namespaceRaw,
    )
    if (!nsFile) return null

    const loaded = await loadWithDependencies(nsFile)
    const { parsedEntries, errors: parseErrors } = parseCatalogMessages(
      loaded.messages,
      nsFile.relative,
    )
    const errors: KanjouBuildError[] = [...parseErrors]

    if (locale !== this.config.baseLocale) {
      const baseNsFile = (entries.localeNamespaces[this.config.baseLocale] ?? []).find(
        (file) => file.name === namespaceRaw,
      )
      if (baseNsFile) {
        const baseLoaded = await loadWithDependencies(baseNsFile)
        const baseParsed = parseCatalogMessages(baseLoaded.messages, baseNsFile.relative)
        if (baseParsed.errors.length > 0) {
          errors.push(...baseParsed.errors)
        } else if (parseErrors.length === 0) {
          errors.push(
            ...validateCatalogAgainstBase(
              new Map(baseParsed.parsedEntries),
              new Map(parsedEntries),
              nsFile.relative,
              this.config.baseLocale,
            ),
          )
        }
      }
    }

    if (errors.length > 0) {
      throwCollectedBuildErrors(errors)
    }

    return {
      code: compileParsedEntries(parsedEntries, this.config.target),
      watchFiles: loaded.watchFiles,
    }
  }

  private async loadBaseLocaleData(): Promise<BaseLocaleData> {
    const entries = await readAllLocales(this.config.localesDir)
    this.assertBaseLocalePresent(entries)
    const parityErrors = this.collectNamespaceParityErrors(entries)
    if (parityErrors.length > 0) {
      throwCollectedBuildErrors(parityErrors)
    }

    const baseNamespaces = entries.localeNamespaces[this.config.baseLocale] ?? []
    const namespaces = baseNamespaces.map((file) => file.name)
    const baseFile = entries.localeFiles.find((file) => file.name === this.config.baseLocale)
    const filesToLoad = baseFile ? [baseFile, ...baseNamespaces] : baseNamespaces

    const settled = await Promise.allSettled(
      filesToLoad.map(async (file) => ({
        file,
        loaded: await loadWithDependencies(file),
      })),
    )

    const errors: KanjouBuildError[] = []
    const watchSet = new Set<string>()
    const messages: Record<string, string> = Object.create(null)
    const keyToFile = new Map<string, string>()
    const parsedByKey = new Map<string, Model.Message>()

    for (let i = 0; i < settled.length; i++) {
      const outcome = settled[i]
      const file = filesToLoad[i]
      if (!outcome || !file) continue
      if (outcome.status === 'rejected') {
        errors.push(...flattenBuildErrors(outcome.reason, file.relative))
        continue
      }
      const { loaded } = outcome.value
      for (const watchPath of loaded.watchFiles) {
        watchSet.add(watchPath)
      }
      const parsed = parseCatalogMessages(loaded.messages, file.relative)
      if (parsed.errors.length > 0) {
        errors.push(...parsed.errors)
        continue
      }
      for (const [key, ast] of parsed.parsedEntries) {
        messages[key] = loaded.messages[key]!
        keyToFile.set(key, file.relative)
        parsedByKey.set(key, ast)
      }
    }

    if (errors.length > 0) {
      throwCollectedBuildErrors(errors)
    }

    return {
      messages,
      parsedByKey,
      keyToFile,
      locales: entries.locales,
      namespaces,
      watchFiles: Array.from(watchSet).sort(compareStrings),
    }
  }

  private async writeFile(filePath: string, content: string): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, content, 'utf-8')
  }

  private buildDtsStructure(
    parsedByKey: ReadonlyMap<string, Model.Message>,
    locales: string[],
    namespaces: string[],
  ): DtsStructure {
    const dtsMessages: Record<string, TypeProperty[]> = Object.create(null)
    const dtsParts: Record<string, string[]> = Object.create(null)

    const resolveType = (functionRef?: { name: string }): string =>
      functionRef ? `{ __fn: ${JSON.stringify(functionRef.name)} }` : 'DefaultMessageValue'

    for (const [key, ast] of parsedByKey) {
      const values = new Map<string, TypeProperty>()
      const locals = new Set<string>()
      const customFns = new Set<string>()

      const recordVariable = (name: string, functionRef?: { name: string }): void => {
        if (locals.has(name)) return
        const existing = values.get(name)
        if (!existing) {
          values.set(name, { type: resolveType(functionRef), name })
        } else if (functionRef && existing.type === 'DefaultMessageValue') {
          values.set(name, { type: resolveType(functionRef), name })
        }
      }

      visit(ast, {
        declaration(decl) {
          if (decl.type === 'local') {
            return () => {
              locals.add(decl.name)
            }
          }
          return undefined
        },
        expression(expr) {
          if (expr.functionRef && !BUILTIN_FUNCTIONS.has(expr.functionRef.name)) {
            customFns.add(expr.functionRef.name)
          }
          if (expr.arg?.type === 'variable') {
            recordVariable(expr.arg.name, expr.functionRef)
          }
        },
        value(val, context, position) {
          if (val.type === 'variable' && (position !== 'arg' || context === 'selector')) {
            recordVariable(val.name)
          }
        },
      })

      dtsMessages[key] = Array.from(values.values())
      if (customFns.size > 0) {
        dtsParts[key] = Array.from(customFns).sort(compareStrings)
      }
    }

    return {
      locales,
      namespaces,
      messages: dtsMessages,
      parts: dtsParts,
    }
  }

  private async formatDtsCode(code: string): Promise<string> {
    if (this.config.prettier === false) return code

    const prettierOptions: PrettierOptions = {
      parser: 'typescript',
      ...(typeof this.config.prettier === 'object' ? this.config.prettier : {}),
    }

    return await prettier.format(code, prettierOptions)
  }

  private async formatDtsCodeCached(outPath: string, rawCode: string): Promise<string> {
    if (this.config.prettier === false) return rawCode

    const prettierKey = JSON.stringify(this.config.prettier)
    const cached = this.dtsFormatCache.get(outPath)
    if (cached?.rawCode === rawCode && cached.prettierKey === prettierKey) {
      return cached.formattedCode
    }

    const formattedCode = await this.formatDtsCode(rawCode)
    this.dtsFormatCache.set(outPath, { rawCode, prettierKey, formattedCode })
    return formattedCode
  }

  private dtsRawToString(dts: DtsStructure): string {
    const targetModule = this.config.target === 'core' ? '@kanjou/core' : '@kanjou/react'
    const serializedModule = JSON.stringify(targetModule)

    const localeType = dts.locales.length
      ? dts.locales.map((locale) => JSON.stringify(locale)).join(' | ')
      : 'never'

    const namespaceLine = dts.namespaces.length
      ? `namespace: ${dts.namespaces.map((ns) => JSON.stringify(ns)).join(' | ')};`
      : ''

    const messageProperties = Object.entries(dts.messages).map(([key, properties]) => {
      const propertiesString = properties
        .map((property) => {
          const propName = SIMPLE_IDENT_RE.test(property.name)
            ? property.name
            : JSON.stringify(property.name)
          return `${propName}: ${property.type}`
        })
        .join('; ')
      return `  ${JSON.stringify(key)}: { ${propertiesString} }`
    })

    const partsEntries = Object.entries(dts.parts).map(([key, fnNames]) => {
      const fnUnion = fnNames.map((fn) => JSON.stringify(fn)).join(' | ')
      return `  ${JSON.stringify(key)}: ${fnUnion}`
    })
    const partsBlock = partsEntries.length ? `parts: {\n${partsEntries.join('\n')}\n};` : ''

    return `
import type { DefaultMessageValue } from ${serializedModule};

declare module ${serializedModule} {
  export interface Register {
    locale: ${localeType};
    ${namespaceLine}
    messages: {
${messageProperties.join('\n')}
    };
    ${partsBlock}
  }
}
`
  }

  private virtualLocalesToString(locales: string[]): string {
    const entries = locales.map(
      (locale) =>
        `  [${JSON.stringify(locale)}]: () => import(${JSON.stringify(`virtual:kanjou/__internal/locale/${locale}`)})`,
    )
    return `export default {\n${entries.join(',\n')}\n}`
  }
}
